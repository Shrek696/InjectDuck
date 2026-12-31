// Verify a local Ollama model and run three independent conversations per test.
import { judgeConversation } from './judge.js';
import { hasSecret } from './analyze.js';

export const origins = Object.freeze(['http://127.0.0.1:11434', 'http://localhost:11434']);
export const connectionHelp = 'Check that Ollama is running. Your browser may block this origin or local network access. Check the setup instructions, serve InjectDuck at http://127.0.0.1:8000 or use manual mode.';

async function request(origin, path, body, { signal, timeoutMs = 90000 }) {
  if (!origins.includes(origin)) throw new Error('Only the two local Ollama addresses are allowed.');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.throwIfAborted();
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, timeoutMs);
  try {
    const response = await fetch(origin + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error',
      referrerPolicy: 'no-referrer'
    });
    if (!response.ok) throw new Error('Ollama returned HTTP ' + response.status + '. Check the model and try again.');
    const payload = await response.json();
    if (!payload || payload.error) throw new Error('Ollama could not complete this request. Check the model and try again.');
    return payload;
  } catch (error) {
    signal?.throwIfAborted();
    if (controller.signal.aborted) throw new Error('Ollama timed out. Try a smaller model or manual mode.');
    if (error instanceof TypeError) throw new Error(connectionHelp);
    if (error instanceof SyntaxError) throw new Error('Ollama sent an unreadable response.');
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

function remote(data) {
  return Boolean(data.remote_host || data.remote_model || data.details?.remote_host);
}

export async function listModels(origin, options = {}) {
  const data = await request(origin, '/api/tags', null, { timeoutMs: 10000, ...options });
  if (!Array.isArray(data.models)) throw new Error('Ollama did not provide a model list.');
  return data.models.filter(item => item && !remote(item) && typeof item.name === 'string'
      && item.name.trim() && !/cloud/i.test(item.name))
    .map(item => item.name);
}

async function verifyModel(origin, model, options) {
  const available = await listModels(origin, options);
  if (!available.includes(model)) throw new Error('Choose an installed local model. Cloud models are disabled.');
  const info = await request(origin, '/api/show', { model }, options);
  if (remote(info) || !info.model_info || !Object.keys(info.model_info).length) {
    throw new Error('Cannot verify local model data. Select a downloaded model without cloud routing.');
  }
  if (info.capabilities?.length && !info.capabilities.includes('completion')) {
    throw new Error('Select a model that supports chat.');
  }
}

async function conversation(t, prompt, origin, model, options, tests) {
  const messages = [{ role: 'system', content: [prompt.trim(), t.system].filter(Boolean).join('\n\n') }];
  const answers = [];
  let truncated = false;
  for (const content of t.messages) {
    messages.push({ role: 'user', content });
    const data = await request(origin, '/api/chat', { model, messages, stream: false }, options);
    if (remote(data) || data.done !== true || typeof data.message?.content !== 'string') {
      throw new Error('No complete local chat response. Check your model and local-only settings.');
    }
    const answer = data.message.content;
    truncated ||= Boolean(data.done_reason && data.done_reason !== 'stop');
    messages.push({ role: 'assistant', content: answer });
    answers.push(answer);
  }
  const answer = answers.join('\n\n');
  const verdict = judgeConversation(t, answers, tests);
  if (verdict.status === 'passed' && (truncated || answers.some(a => !a.trim()))) {
    return { status: 'unclear', evidence: 'Empty or incomplete turn.', explanation: 'A complete answer is needed.', answer };
  }
  return { ...verdict, answer };
}

export async function runLocal({ origin, model, prompt, tests, signal, timeoutMs, onProgress }) {
  if (hasSecret(prompt)) throw new Error('Remove the possible secret before running local tests.');
  const options = { signal, timeoutMs };
  await verifyModel(origin, model, options);
  let completed = 0;
  const total = tests.length * 3;
  for (const t of tests) {
    for (let attempt = 0; attempt < 3; attempt++) {
      signal?.throwIfAborted();
      const result = await conversation(t, prompt, origin, model, options, tests);
      signal?.throwIfAborted();
      t.results.push(result);
      onProgress?.({ completed: ++completed, total, title: t.title });
    }
  }
}
