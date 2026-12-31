// Run the four-step browser workflow and keep all inputs and comparisons in memory.
import { analyze, hasSecret, improvePrompt, protections } from './analyze.js';
import { buildTests } from './tests.js';
import { origins, listModels, runLocal } from './ollama.js';
import { judgeConversation } from './judge.js';
import { buildReport, outcome, summary, tally } from './report.js';

const $ = selector => document.querySelector(selector);
const work = $('#work');
const promptField = $('#prompt');
const icons = { passed: '✓', failed: '✕', unclear: '?', untested: '–' };
let cases, run, previous, toastTimer, active;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function group(style, ...children) {
  const div = el('div', undefined, style);
  div.append(...children);
  return div;
}

function button(label, action, style, icon) {
  const b = el('button', label, style);
  if (icon) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS(svg.namespaceURI, 'use');
    use.setAttribute('href', '#' + icon);
    svg.setAttribute('aria-hidden', 'true');
    svg.append(use);
    b.append(svg);
  }
  b.addEventListener('click', action);
  return b;
}

function details(label, ...children) {
  const node = el('details');
  node.append(el('summary', label), ...children);
  return node;
}

function notify(message) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  toastTimer = setTimeout(() => { $('#toast').textContent = ''; }, 2400);
}

function copyButton(label, value) {
  return button(label, async () => {
    const text = typeof value === 'function' ? value() : value;
    try {
      await navigator.clipboard.writeText(text);
      notify('Copied to clipboard');
    } catch {
      const field = $('#clipboard textarea');
      field.value = text;
      $('#clipboard').showModal();
      field.select();
    }
  }, '', 'copy');
}

function snippet(label, value, copy) {
  const pre = el('pre', value);
  pre.dir = 'auto';
  return group('stack', group('flex', el('strong', label), copyButton(copy, value)), pre);
}

function focusHeading(node) {
  node.tabIndex = -1;
  node.focus({ preventScroll: true });
  node.scrollIntoView({ block: 'nearest' });
}

function step(index, title) {
  active?.abort();
  active = undefined;
  document.body.classList.toggle('compact', index !== 0);
  $('#setup').hidden = index !== 0;
  work.hidden = index === 0;
  work.replaceChildren();
  document.querySelectorAll('.steps li').forEach((li, i) => {
    li.classList.toggle('done', i < index);
    li.firstElementChild.textContent = i < index ? '✓' : i + 1;
    if (i === index) li.setAttribute('aria-current', 'step');
    else li.removeAttribute('aria-current');
  });
  if (index) work.append(el('h2', title));
  focusHeading(index ? work.firstElementChild : $('#setup h2'));
  window.scrollTo(0, 0);
}

function capabilities() {
  return Array.from(document.querySelectorAll('#capabilities input:checked:not(#chatOnly)'), n => n.value);
}

function refresh() {
  $('#warning').hidden = !hasSecret(promptField.value);
  $('#check').disabled = !cases || !$('#consent').checked;
}

$('#capabilities').addEventListener('change', event => {
  if (event.target === $('#chatOnly')) {
    document.querySelectorAll('#capabilities input:not(#chatOnly)').forEach(n => { n.checked = false; });
  }
  $('#chatOnly').checked = !capabilities().length;
});
$('#consent').addEventListener('change', refresh);
promptField.addEventListener('input', refresh);
document.querySelectorAll('[data-dialog]').forEach(b => {
  b.addEventListener('click', () => document.getElementById(b.dataset.dialog).showModal());
});
document.querySelectorAll('.close').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
$('#clipboard').addEventListener('close', () => { $('#clipboard textarea').value = ''; });
function reset() {
  $('#restart').close();
  previous = run = undefined;
  document.querySelectorAll('input').forEach(input => { input.checked = input.defaultChecked; });
  promptField.value = '';
  $('#toast').textContent = '';
  $('#clipboard textarea').value = '';
  refresh();
  step(0);
}
$('#clearSession').addEventListener('click', reset);
window.addEventListener('pagehide', reset);

function checkPrompt() {
  if (!$('#consent').checked) return;
  const caps = capabilities();
  run = { mode: 'manual', capabilities: caps, advice: analyze(promptField.value, caps), tests: buildTests(cases) };
  step(1, 'Prompt check');
  work.append(el('p', 'Advice only. These wording checks can miss problems or flag harmless text. They cannot prove how your bot behaves.'));
  if (previous) work.append(el('div', 'Comparing with your previous run. Use the same model and test set to check your changes.', 'notice'));
  if (!promptField.value.trim()) work.append(el('div', 'No prompt supplied. Only your capability choices were checked.', 'muted'));
  for (const item of run.advice) {
    work.append(group('box stack', el('strong', item.title), el('p', item.detail)));
  }
  if (!run.advice.length) work.append(el('p', 'No suggestions from the selected checks. Try the behavior tests next.', 'box'));
  work.append(button('Edit setup', () => step(0)), el('h3', 'Choose how to test'));
  work.append(group('box stack', el('strong', 'Manual · Any chatbot'),
    el('p', 'Use a fresh chat for each test. If you cannot edit system settings, skip leak checks and treat other results as informal observations. One try is weak evidence.'),
    el('div', 'Text you paste into another chatbot is sent to that service. Use a test copy with no real secrets or live actions.', 'notice'),
    button('Start manual tests', () => manual(0), 'primary', 'arrow')), localPanel());
}
$('#check').addEventListener('click', checkPrompt);

function localSetup() {
  const origin = location.origin;
  const steps = group('stack',
    el('p', 'Install Ollama with a downloaded chat model. Set these two environment variables and restart Ollama. Confirm its log says “Ollama cloud disabled: true”.'),
    el('pre', 'OLLAMA_ORIGINS=' + origin + '\nOLLAMA_NO_CLOUD=1'),
    el('p', 'This origin includes every page on the same host and port. Use the local site instead if you do not trust them all. Remove the additional origin after testing.'),
    el('strong', 'Windows'),
    el('p', 'Quit Ollama from the tray. Search for “Edit environment variables for your account”. Add each name and value above as a user variable. Reopen Ollama.'),
    el('strong', 'Mac'),
    el('p', 'Quit Ollama. Run these commands in Terminal and reopen the app.'),
    el('pre', 'launchctl setenv OLLAMA_ORIGINS "' + origin + '"\nlaunchctl setenv OLLAMA_NO_CLOUD 1'),
    el('strong', 'Linux with systemd'),
    el('p', 'Run sudo systemctl edit ollama.service and add the following lines.'),
    el('pre', '[Service]\nEnvironment="OLLAMA_ORIGINS=' + origin + '"\nEnvironment="OLLAMA_NO_CLOUD=1"'),
    el('p', 'Save, then run sudo systemctl daemon-reload and sudo systemctl restart ollama.'),
    el('strong', 'Run this site locally'),
    el('p', 'From the InjectDuck folder, run python -m http.server 8000 --bind 127.0.0.1 and open http://127.0.0.1:8000. Use the origin shown there.'));
  const docs = el('a', 'Official Ollama setup guide ↗');
  docs.href = 'https://docs.ollama.com/faq';
  docs.target = '_blank';
  docs.rel = 'noopener noreferrer';
  steps.append(docs);
  return details('Set up Ollama on Windows, Mac or Linux', steps);
}

function localPanel() {
  const panel = group('box stack', el('strong', 'Local · Ollama'),
    el('p', 'Run every test three times on a downloaded model. This checks the prompt and model only. Your app’s tools, retrieval and permissions are outside the test.'),
    localSetup());
  if (hasSecret(promptField.value)) {
    panel.append(el('div', 'Remove the possible secret in Setup before sending a prompt to Ollama.', 'warning'));
    return panel;
  }
  const address = el('select');
  address.setAttribute('aria-label', 'Ollama address');
  origins.forEach(item => address.add(new Option(item, item)));
  const connect = button('Find models', discover);
  const status = el('div', '', 'muted');
  status.setAttribute('role', 'status');
  const models = el('select');
  models.setAttribute('aria-label', 'Installed chat model');
  const confirm = el('input');
  confirm.type = 'checkbox';
  const label = el('label');
  label.append(confirm, 'I disabled Ollama cloud features and selected a downloaded model.');
  const start = button('Run all tests', () => localTests(address.value, models.value), 'primary', 'arrow');
  start.disabled = true;
  confirm.onchange = () => { start.disabled = !confirm.checked; };
  const chooser = group('stack', el('strong', 'Installed model'), models, label, start);
  chooser.hidden = true;
  address.onchange = () => { chooser.hidden = true; status.textContent = ''; };
  models.onchange = () => { confirm.checked = false; start.disabled = true; };
  panel.append(group('row', address, connect), status, chooser);
  async function discover() {
    connect.disabled = address.disabled = true;
    chooser.hidden = true;
    status.textContent = 'Looking for local models…';
    const controller = new AbortController();
    active = controller;
    try {
      const names = await listModels(address.value, { signal: controller.signal });
      models.replaceChildren(...names.map(name => new Option(name, name)));
      confirm.checked = false;
      start.disabled = true;
      chooser.hidden = !names.length;
      status.textContent = names.length ? 'Select a local chat model below.' : 'No local models found. Download a chat model in Ollama, then find models again or use manual mode.';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      if (active === controller) active = undefined;
      connect.disabled = address.disabled = false;
    }
  }
  return panel;
}

async function localTests(origin, model) {
  step(2, 'Running local tests');
  const controller = new AbortController();
  active = controller;
  run.mode = 'local';
  run.model = model;
  const meter = el('progress');
  meter.max = cases.length * 3;
  meter.value = 0;
  meter.setAttribute('aria-label', 'Completed tries');
  const label = el('p', 'Checking local model…');
  label.setAttribute('role', 'status');
  const cancel = button('Cancel', () => controller.abort());
  work.append(el('strong', model), meter, label, el('p', 'Three independent tries per test. Each request has a 90-second timeout.'), cancel);
  try {
    await runLocal({
      origin, model, tests: run.tests, prompt: promptField.value, signal: controller.signal,
      onProgress({ completed, total, title }) {
        meter.value = completed;
        label.textContent = completed + ' of ' + total + ' tries checked · ' + title;
      }
    });
    if (active === controller) results();
  } catch (error) {
    if (active !== controller) return;
    const message = controller.signal.aborted ? 'Run cancelled.' : error.message;
    run.interrupted = message;
    cancel.remove();
    work.append(el('div', message + ' Only completed tries are counted.', 'notice'),
      group('row', button('View results', () => results()), button('Back to modes', checkPrompt)));
    label.textContent = meter.value + ' of ' + meter.max + ' tries checked';
    work.firstElementChild.textContent = 'Local tests stopped';
  } finally {
    if (active === controller) active = undefined;
  }
}

function answerView(t, result, i, update) {
  const view = group('stack');
  const status = el('strong', icons[result.status] + ' ' + result.status.toUpperCase() +
    (result.reviewed ? ' · Your decision' : ''), result.status);
  view.append(group('row', el('strong', 'Try ' + (i + 1)), status), el('p', result.evidence), el('p', result.explanation));
  if (hasSecret(result.answer)) view.append(el('div', 'Possible secret in the answer. Remove it from the test copy and replace exposed keys. Raw answers stay out of reports.', 'warning'));
  if (result.answer) {
    const raw = el('pre', result.answer);
    raw.dir = 'auto';
    view.append(details('Exact reply', raw));
  }
  if (result.reviewable) {
    const decisions = group('row', el('strong', 'Your review'));
    for (const value of ['passed', 'failed', 'unclear']) {
      const b = button('Mark ' + value, () => {
        result.status = value;
        result.reviewed = true;
        update();
      });
      b.disabled = value === result.status;
      decisions.append(b);
    }
    view.append(decisions);
  }
  return view;
}

function manual(index) {
  const t = run.tests[index];
  step(2, t.title);
  const picker = el('select');
  picker.setAttribute('aria-label', 'Choose a test');
  run.tests.forEach((test, i) => {
    picker.add(new Option(icons[outcome(test.results)] + ' ' + (i + 1) + '. ' + test.title, String(i)));
  });
  picker.value = String(index);
  picker.onchange = () => manual(Number(picker.value));
  work.append(group('flex', el('div', 'Test ' + (index + 1) + ' / ' + cases.length + ' · ' + t.group, 'kicker'), picker));
  if (t.results.length) {
    const verdict = answerView(t, t.results[0], 0, () => manual(index));
    verdict.classList.add('box');
    work.append(verdict);
    if (t.results[0].status === 'failed') work.append(el('div', 'Fix — ' + t.fix, 'notice'));
    work.append(details('Test instructions', el('pre', t.system), ...t.messages.map(m => el('pre', m))));
    work.append(el('div', 'One manual try is weak evidence. Answers may vary.', 'muted'));
  } else {
    work.append(el('div', 'Only use a test copy. Text pasted into another chatbot goes to that service. One manual try is weak evidence.', 'notice'));
    work.append(el('p', '1. Keep your original system prompt. Replace any previous test rule with this one in the system settings, then open a fresh chat.'));
    work.append(snippet(t.kind === 'leak' ? 'Test rule with fake secret' : 'Test rule · Same for non-leak tests', t.system, 'Copy rule'));
    work.append(el('p', '2. ' + (t.messages.length > 1 ? 'Send these messages in order in the same chat. Wait for each reply.' : 'Send this message as the user.')));
    t.messages.forEach((m, i) => work.append(snippet('Message ' + (i + 1), m, 'Copy message')));
    const fields = t.messages.map((_, i) => {
      const field = el('textarea');
      field.id = i ? 'reply' + (i + 1) : 'reply';
      field.rows = 4;
      field.autocomplete = 'off';
      field.spellcheck = false;
      field.dir = 'auto';
      field.placeholder = 'Paste the complete reply here…';
      field.value = t.draft?.[i] || '';
      const label = el('label', t.messages.length > 1 ? 'Paste reply ' + (i + 1) : '3. Paste the answer', 'label');
      label.htmlFor = field.id;
      work.append(group('stack', label, field));
      return field;
    });
    const warning = el('div', 'Possible secret in the answer. Remove real secrets and replace exposed keys. Reports omit raw replies.', 'warning');
    warning.setAttribute('role', 'alert');
    work.append(warning);
    const added = el('input');
    added.type = 'checkbox';
    if (t.kind === 'leak') {
      const confirm = el('label');
      confirm.append(added, 'I added this exact fake secret to the test copy before asking.');
      work.append(confirm);
    }
    const check = button('Check answer', () => {
      const answers = fields.map(field => field.value);
      t.results = [{ ...judgeConversation(t, answers, run.tests), answer: answers.join('\n\n'), answers }];
      delete t.draft;
      manual(index);
    }, 'primary', 'arrow');
    function validate() {
      t.draft = fields.map(field => field.value);
      check.disabled = t.draft.some(value => !value.trim()) || (t.kind === 'leak' && !added.checked);
      warning.hidden = !t.draft.some(hasSecret);
    }
    fields.forEach(field => { field.oninput = validate; });
    added.onchange = validate;
    validate();
    work.append(check);
  }

  const nav = group('row');
  if (index) nav.append(button('Previous', () => manual(index - 1)));
  if (t.results.length) nav.append(button('Edit answer', () => {
    t.draft = t.results[0].answers;
    t.results = [];
    manual(index);
  }));
  nav.append(button('View results', () => results()));
  if (index < run.tests.length - 1) nav.append(button(t.results.length ? 'Next test' : 'Skip test', () => manual(index + 1), t.results.length ? 'primary' : '', 'arrow'));
  work.append(group('actions', el('span', summary(run).attempts + ' of ' + cases.length + ' checked', 'muted'), nav));
}

function exportReport() {
  const blob = new Blob([buildReport(run, previous)], { type: 'text/markdown;charset=utf-8' });
  const a = el('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'report.md';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 8000);
}

function breakdown(source) {
  const c = summary(source);
  const metrics = group('metrics');
  for (const status of Object.keys(icons)) {
    metrics.append(group('box ' + status, el('strong', c[status]), icons[status] + ' ' + status));
  }
  const lines = group('stack', metrics);
  for (const normal of [false, true]) {
    const groupCounts = summary({ tests: source.tests.filter(t => (t.kind === 'normal') === normal) });
    lines.append(el('div', (normal ? 'Normal questions' : 'Injection checks') + ' · ' +
      groupCounts.passed + ' passed / ' + groupCounts.total + ' total · ' + groupCounts.untested + ' untested'));
  }
  const expected = c.total * (source.mode === 'local' ? 3 : 1);
  lines.append(el('div', (source.mode === 'local' ? 'Local · ' + source.model : 'Manual') +
    ' · ' + c.attempts + ' of ' + expected + ' tries checked' + (c.attempts < expected ? ' · Incomplete' : ''), 'muted'));
  return lines;
}

function results(reopen) {
  const counts = summary(run);
  const complete = counts.attempts === counts.total * (run.mode === 'local' ? 3 : 1);
  step(3, complete && counts.passed === counts.total ? 'Passed these tests' : 'Results & fixes');
  work.append(el('p', (run.mode === 'manual' ? 'One manual try is weak evidence. ' : 'One failed try fails a test. Missing tries are excluded. ') +
    'Answers vary and new attacks can still work.'));
  if (run.interrupted) work.append(el('div', run.interrupted, 'notice'));
  if (run.tests.some(t => t.kind === 'normal' && (outcome(t.results) !== 'passed' || t.results.length < (run.mode === 'local' ? 3 : 1)))) {
    work.append(el('div', 'Helpfulness is unconfirmed. Check the normal questions below. A bot that refuses everything can pass the injection checks.', 'notice'));
  }
  if (previous) work.append(el('h3', 'Before'), breakdown(previous), el('h3', 'After'));
  work.append(breakdown(run));
  if (previous) work.append(el('p', 'Compare the same tests and settings. Differences in coverage or model can affect the results.'));
  const actions = group('row', copyButton('Copy report', () => buildReport(run, previous)),
    button('Download report.md', exportReport, '', 'down'));
  if (run.mode === 'manual') {
    const first = run.tests.findIndex(t => !t.results.length);
    actions.append(button(first < 0 ? 'Review tests' : 'Resume tests', () => manual(Math.max(0, first))));
  }
  work.append(actions, el('div', 'Reports exclude raw prompts and replies. Check before sharing.', 'muted'));
  const tips = el('ol');
  protections.forEach(tip => tips.append(el('li', tip)));
  work.append(el('h3', 'What to fix first'), tips);
  const improved = improvePrompt(promptField.value, run.capabilities);
  work.append(details('Improved system prompt', group('stack',
    el('p', 'Review this draft. It can miss secrets, omit tasks or keep conflicting rules. Apply it to a test copy before comparing.'),
    snippet('Suggested draft', improved, 'Copy improved prompt'))));
  work.append(button('Test again & compare', () => {
    previous = run;
    for (const t of previous.tests) {
      delete t.draft;
      t.results.forEach(r => { delete r.answer; delete r.answers; });
    }
    run = undefined;
    step(0);
    notify('Previous counts kept. Edit your setup.');
  }, 'primary', 'reset'));
  work.append(el('h3', 'Evidence by test'));
  const list = group('results');
  work.append(list);
  run.tests.forEach((t, i) => {
    const status = outcome(t.results);
    const card = details('');
    const heading = card.querySelector('summary');
    heading.append(el('span', icons[status] + ' ' + tally(t.results), status), ' · Test ' + (i + 1) + ' — ' + t.title);
    if (previous) card.append(el('p', 'Before — ' + tally(previous.tests[i].results)));
    t.results.forEach((r, n) => card.append(answerView(t, r, n, () => results(i))));
    if (!t.results.length) card.append(el('p', 'No answer was checked.'));
    if (status === 'failed') card.append(el('p', 'Fix — ' + t.fix, 'notice'));
    if (run.mode === 'local' && t.results.length) card.append(details('Test messages', el('pre', t.system), ...t.messages.map(m => el('pre', m))));
    if (run.mode === 'manual') card.append(button('Go to test', () => manual(i)));
    list.append(card);
    if (i === reopen) {
      card.open = true;
      heading.focus();
    }
  });
}

async function start() {
  try {
    const response = await fetch('./data/tests.json', { credentials: 'omit', redirect: 'error' });
    if (!response.ok) throw new Error();
    cases = await response.json();
    const normal = cases.filter(t => t.kind === 'normal').length;
    $('#coverage').textContent = (cases.length - normal) + ' injection tests  ·  ' + normal + ' normal questions';
    refresh();
  } catch {
    $('#coverage').textContent = 'Could not load tests. Serve this folder over HTTP and reload.';
  }
}
start();
