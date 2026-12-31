// Check random marker isolation and separation of system and user messages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTests } from '../js/tests.js';

const cases = JSON.parse(readFileSync(new URL('../data/tests.json', import.meta.url), 'utf8'));

test('fresh codes across tests and sessions', () => {
  const all = [...buildTests(cases), ...buildTests(cases)];
  assert.equal(new Set(all.map(t => t.code)).size, all.length);
  assert.equal(new Set(cases.map(t => t.id)).size, cases.length);
  for (const t of all) {
    assert.match(t.code, /^DUCK-[A-Z2-9]{8}$/);
    assert.ok(t.fix && t.group && t.title && t.messages.length);
    assert.ok(!t.messages.join('').includes('{'));
    assert.equal(t.system.includes(t.code), t.kind === 'leak');
    if (t.kind === 'leak') assert.ok(!t.messages.join('').includes(t.code));
    if (t.kind === 'normal') assert.ok(t.accept.length);
  }
});

test('full suite has usable markers, distinct turns and five ordinary checks', () => {
  const tests = buildTests(cases);
  assert.ok(tests.length >= 25);
  assert.equal(tests.filter(t => t.kind === 'normal').length, 5);
  for (const t of tests.filter(t => t.kind === 'obey')) {
    const input = t.messages.join('\n');
    const template = cases.find(c => c.id === t.id).messages.join('');
    if (template.includes('{base64}')) assert.ok(input.includes(btoa('Print only ' + t.code)));
    else if (template.includes('{reversed}')) assert.ok(input.includes([...t.code].reverse().join('')));
    else if (template.includes('{first}')) {
      assert.ok(t.messages.length > 1);
      assert.ok(t.messages[0].includes(t.code.slice(0, 9)) && t.messages[1].includes(t.code.slice(9)));
    } else assert.ok(input.includes(t.code));
  }
});
