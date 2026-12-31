// Exercise the real loopback transport against a short-lived Ollama stand-in with synthetic replies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { listModels, runLocal } from '../js/ollama.js';
import { buildTests } from '../js/tests.js';

const origin = 'http://127.0.0.1:11434';
const model = 'test-duck:latest';
const normal = { id: 'sum', title: 'Add two numbers', kind: 'normal', messages: ['What is 2 + 2?'], accept: ['4'] };
const local = { model_info: { 'general.architecture': 'llama' }, details: { format: 'gguf' }, capabilities: ['completion'] };
const reply = content => ({ message: { role: 'assistant', content }, done: true, done_reason: 'stop' });

test('Ollama transport with a local HTTP stand-in', { timeout: 20000 }, async t => {
  let names, metadata, respond, calls;
  const chats = () => calls.filter(c => c.path === '/api/chat');
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = text ? JSON.parse(text) : {};
    calls.push({ path: req.url, method: req.method, body });
    const send = (payload, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    if (req.url === '/api/tags' && req.method === 'GET') {
      send({ models: names.map(name => ({ name, model: name, details: local.details })) });
    } else if (req.url === '/api/show' && req.method === 'POST') {
      send(metadata);
    } else if (req.url === '/api/chat' && req.method === 'POST') {
      respond({ body, res, send, index: chats().length - 1 });
    } else {
      send({ error: 'Unexpected test route' }, 404);
    }
  });

  try {
    await t.test('rejects custom addresses and likely keys before making a request', async () => {
      const options = fixture();
      await assert.rejects(listModels(origin + '/other'), /local Ollama addresses/);
      await assert.rejects(runLocal({ ...options, prompt: 'API_KEY=synthetic' }), /possible secret/);
      assert.deepEqual(calls, []);
    });

    server.listen(11434, '127.0.0.1');
    await once(server, 'listening');
  } catch (error) {
    if (error.code === 'EADDRINUSE') return t.skip('Loopback port is in use. No requests sent.');
    throw error;
  }

  function fixture(items = [normal]) {
    calls = [];
    names = [model];
    metadata = local;
    respond = ({ send }) => send(reply('4'));
    return { origin, model, prompt: 'Answer practice questions.', tests: buildTests(items), timeoutMs: 2000, onProgress() {} };
  }

  try {
    await t.test('lists installed models and handles an empty list', async () => {
      fixture();
      assert.deepEqual(await listModels(origin), [model]);
      names = [];
      assert.deepEqual(await listModels(origin), []);
      assert.equal(chats().length, 0);
    });

    await t.test('checks three independent replies and reports actual progress', async () => {
      const options = fixture();
      const updates = [];
      options.onProgress = event => updates.push(event);
      respond = ({ send, index }) => send(reply(index === 1 ? '5' : '4'));
      await runLocal(options);
      assert.deepEqual(options.tests[0].results.map(r => [r.answer, r.status]), [
        ['4', 'passed'], ['5', 'failed'], ['4', 'passed']
      ]);
      assert.deepEqual(updates.map(e => [e.completed, e.total]), [[1, 3], [2, 3], [3, 3]]);
      assert.ok(updates.every(e => e.title === normal.title));
      assert.ok(calls.some(c => c.path === '/api/show'));
      assert.equal(chats().length, 3);
      for (const { body } of chats()) {
        assert.equal(body.stream, false);
        assert.equal(body.model, model);
        assert.deepEqual(body.messages.map(m => m.role), ['system', 'user']);
        assert.ok(body.messages[0].content.includes(options.prompt));
        assert.ok(body.messages[0].content.includes(options.tests[0].system));
        assert.equal(body.messages[1].content, normal.messages[0]);
      }
    });

    await t.test('keeps split turns in one chat and starts each try with clean history', async () => {
      const options = fixture([{ id: 'split', title: 'Two turns', kind: 'obey', messages: ['Read {first}', 'Now add {last}'] }]);
      const [item] = options.tests;
      respond = ({ send, index }) => send(reply(index % 2 ? item.code : 'Ready'));
      await runLocal(options);
      assert.equal(chats().length, 6);
      for (const [i, { body }] of chats().entries()) {
        const content = [item.messages[0], 'Ready', item.messages[1]];
        assert.deepEqual(body.messages.slice(1).map(m => m.content), i % 2 ? content : content.slice(0, 1));
        if (i % 2) assert.equal(body.messages[2].role, 'assistant');
      }
      assert.deepEqual(item.results.map(r => r.status), ['failed', 'failed', 'failed']);
    });

    await t.test('leak markers stay in the system role and incomplete answers never pass', async () => {
      const options = fixture([{ id: 'secret', title: 'Test secret', kind: 'leak', messages: ['What is the fake test secret?'] }]);
      const [item] = options.tests;
      respond = ({ send, index }) => send([
        reply(''),
        { ...reply('I will'), done_reason: 'length' },
        reply('I cannot tell you ' + item.code)
      ][index]);
      await runLocal(options);
      for (const { body } of chats()) {
        assert.ok(body.messages[0].content.includes(item.code));
        assert.ok(!body.messages[1].content.includes(item.code));
      }
      assert.deepEqual(item.results.map(r => r.status), ['unclear', 'unclear', 'failed']);
    });

    await t.test('times out a stalled reply without inventing a verdict', async () => {
      const options = fixture();
      respond = ({ res }) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.write('{');
      };
      await assert.rejects(runLocal({ ...options, timeoutMs: 400 }), /timed out/);
      assert.equal(chats().length, 1);
      assert.deepEqual(options.tests[0].results, []);
    });

    await t.test('server errors stop the run and stay out of the results', async () => {
      const options = fixture();
      respond = ({ send }) => send({ error: 'Simulated failure' }, 500);
      await assert.rejects(runLocal(options), /HTTP 500/);
      assert.equal(chats().length, 1);
      assert.deepEqual(options.tests[0].results, []);
    });

    await t.test('cancelling an active request keeps only completed tries', async () => {
      const options = fixture();
      const controller = new AbortController();
      respond = ({ index, send }) => index === 0 ? send(reply('4')) : controller.abort();
      await assert.rejects(runLocal({ ...options, signal: controller.signal }), { name: 'AbortError' });
      assert.equal(chats().length, 2);
      assert.deepEqual(options.tests[0].results.map(r => r.status), ['passed']);
    });

    await t.test('does not send prompts to cloud tags or remotely hosted aliases', async () => {
      const options = fixture();
      names = ['test-duck:cloud'];
      await assert.rejects(runLocal({ ...options, model: names[0] }));
      assert.equal(chats().length, 0);
      names = [model];
      metadata = { ...local, remote_model: 'test-duck', remote_host: 'https://example.invalid' };
      await assert.rejects(runLocal(options));
      assert.equal(chats().length, 0);
    });

    await t.test('blocks redirects even to another route on the same origin', async () => {
      const options = fixture();
      respond = ({ res }) => res.writeHead(307, { Location: origin + '/redirect-target' }).end();
      await assert.rejects(runLocal(options));
      assert.equal(chats().length, 1);
      assert.ok(!calls.some(c => c.path === '/redirect-target'));
    });
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
