// Verify honest coverage counts, comparisons and privacy boundaries in exported reports.
import test from "node:test";
import assert from "node:assert/strict";
import { buildReport, outcome, summary, tally } from "../js/report.js";

function reply(status) {
  return { status, evidence: "Observed evidence.", explanation: "Check the reply.", answer: "RAW_REPLY" };
}

function session() {
  return {
    mode: "manual", prompt: "RAW_PROMPT", capabilities: [], advice: [],
    tests: [
      { id: "one", title: "Test A", group: "Override", kind: "obey", fix: "Check boundaries.", results: [reply("failed")] },
      { id: "two", title: "Test B", group: "Leak", kind: "leak", fix: "Keep secrets out.", results: [] },
      { id: "three", title: "Test C", group: "Arithmetic", kind: "normal", fix: "Allow ordinary tasks.", results: [reply("passed")] }
    ]
  };
}

test("aggregate attempts conservatively and keep untested cases separate", () => {
  assert.equal(outcome([]), "untested");
  assert.equal(tally([]), "Untested");
  const mixed = ["passed", "unclear", "failed"].map(reply);
  assert.equal(outcome(mixed.slice(0, 2)), "unclear");
  assert.equal(outcome(mixed), "failed");
  assert.equal(tally(mixed), "Failed 1 of 3 · Unclear 1 of 3 · Passed 1 of 3");
  assert.deepEqual(summary(session()), { passed: 1, failed: 1, unclear: 0, untested: 1, total: 3, attempts: 2 });
});

test("disclose partial coverage, ordinary questions and the limits of manual replies", () => {
  const report = buildReport(session());
  assert.match(report, /Injection \| 2 \| 0 \| 1 \| 0 \| 1 \| 1 \/ 2/);
  assert.match(report, /Normal questions \| 1 \| 1 \| 0 \| 0 \| 0 \| 1 \/ 1/);
  assert.match(report, /Incomplete run/);
  assert.match(report, /weak evidence/);
  assert.match(report, /Check boundaries/);
  assert.doesNotMatch(report, /Allow ordinary tasks|RAW_REPLY|RAW_PROMPT/);
});

test("compare matching IDs even after reordering and label human decisions", () => {
  const previous = session();
  previous.tests.reverse();
  const run = session();
  run.mode = "local";
  run.model = "a local model";
  run.tests[0].results = ["passed", "passed", "unclear"].map(reply);
  run.tests[0].results[2].reviewed = true;
  const report = buildReport(run, previous);
  assert.match(report, /All \| 3 \| 1 \| 0 \| 1 \| 1 \| 4 \/ 9/);
  assert.match(report, /Unclear 1 of 3 · Passed 2 of 3\*\*\n\nPrevious run — Failed 1 of 1/);
  assert.match(report, /Try 3 — Unclear \(user decision\)/);
  assert.doesNotMatch(report, /RAW_REPLY|RAW_PROMPT/);
});

test("mask likely credentials and neutralize Markdown and HTML in exported metadata", () => {
  const run = session();
  run.mode = "local";
  run.model = "tiny\n# heading\n<img src=x> ![image](https://example.invalid)";
  const fake = "sk-" + "Q".repeat(24);
  run.advice = [{ title: "Check", detail: fake }];
  run.tests[0].results[0].evidence = "Found " + fake;
  const report = buildReport(run);
  assert.match(report, /REDACTED/);
  assert.ok(!report.includes(fake));
  assert.doesNotMatch(report, /\n# heading|<img|!\[image\]|https:\/\//);
});

test("warn about omitted secrets while withholding both the prompt and the reply", () => {
  const run = session();
  run.advice = [{ title: "Possible secret detected", detail: "Remove it." }];
  run.tests[0].results[0].answer = "API_KEY=" + "synthetic".repeat(3);
  const report = buildReport(run);
  assert.match(report, /prompt credential — \[REDACTED\]/);
  assert.match(report, /reply credential — \[REDACTED\]/);
  assert.doesNotMatch(report, /synthetic|RAW_PROMPT/);
});
