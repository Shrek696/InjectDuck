# InjectDuck verification

## Local release checks

| Check | Observed result |
| --- | --- |
| Node.js 26.15.1 | `node --test` passed 38 tests, with no failures or skips. |
| Manual mode | Completed all 25 cases in a real browser under `/InjectDuck/`. Three deliberately returned codes produced three failures. All five correct normal answers passed. These were synthetic replies. |
| Interaction | Checked consent, setup, dialogs, copying and its blocked-clipboard fallback, navigation, skips, reply edits, human review, before and after counts, report download and reset. Tab showed a focus ring and Space toggled consent. |
| Untrusted input | Checked a 150,000-character prompt and a reply over 250,000 characters. Literal script and image tags remained text. A synthetic key produced a warning and a redaction notice in the downloaded report. Raw replies and prompts were absent. |
| Ollama simulation | A loopback HTTP fixture exercised three attempts per case, empty model lists, slow replies, errors, incomplete replies, cancellation, redirects, cloud rejection and split turns. |
| Browser local mode | A complete run showed 75 checked tries and 81 chat requests because two cases have two turns. A deliberately mixed test showed one failure in three tries. Also checked cancellation, server errors and the disconnected fallback. |
| Network | Browser network diagnostics and resource entries showed same-site assets in manual mode. Local mode added only the selected loopback service on port 11434. Checks excluded intentional navigation to documentation. |
| Layout | Desktop and narrow browser viewports, including 320 and 390 CSS pixels. No physical phone test. |

A real Ollama model was **not tested**. No runnable Ollama installation or listening service was found. Nothing was installed. The fixture verifies the app's behavior and transport, not how any particular model responds. No production chatbot or real tool action was used.

## Three good first issue suggestions

1. **Add a normal Swedish question.** Include a small set of accepted short answers and a wrong-answer regression test. Update the documented suite totals.
2. **Filter evidence by result.** Add a keyboard-accessible selector for failed, unclear, passed and untested cases. Keep the overall counts and report unchanged.
3. **Add an Arabic setup guide.** Document the manual workflow with a right-to-left example and a fictional code. Link the guide from the README and ask a fluent reader to review it.
