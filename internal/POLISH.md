# Polish pass

## 24 Dec 2026, 23:20 IST to 25 Dec 2026, 00:30 IST

### Scores before (three strict judges, official criteria, out of 10)

Read as the published post, the live demo, the replay page and the repository.

| Judge | 1. Meaningful use of Sentry Agent Tracing | 2. How clearly the traces are explained | 3. Originality and creativity | Mean |
|---|---|---|---|---|
| A, Sentry engineer | 8.5: hand-built spans that follow the manual guide, conversation ids, eval attributes searchable in Explore, the context ledger | 8.0 | 8.0 | 8.2 |
| B, DEV editor | 8.0 | 7.0: the required "Traces and Screenshots" section is one sentence; the title says 0 of 30, the table says 1 of 30 | 8.5 | 7.8 |
| C, skeptic | 7.5: the post says error status feeds the Tools dashboard but never shows that dashboard; no Models dashboard | 7.5: the replay page shows "+2300.0%" for correct turns, which reads like a gimmick | 8.0 | 7.7 |
| **Mean** | **8.0** | **7.5** | **8.2** | **7.9** |

What all three liked: the green-but-wrong ledger span, `agent.tool.error_message` next to `gen_ai.tool.call.result`, the stale tool results seen through Conversations, the honest "what the fixes did not fix" section.

### The three biggest weaknesses, and what was done

1. **The required "Traces and Screenshots" section was empty in practice.** It said "inline above". A judge scanning the template sections finds nothing there.
   Fixed in `POST.md`: an index of all ten screenshots, what each proves and which section it backs, plus the exact Sentry searches (conversation id pattern, the `eval.correct:false` query) that find the same traces. **The live DEV post still has the old text: owner pastes it (OWNER-TODO).**

2. **The headline number disagreed with the table, and the replay page made it worse.** Title "0 of 30", table "1 of 30", replay page "+2300.0%".
   Fixed: the table cell now reads "1 of 30 (0 when read by hand, see below)", which points at the paragraph that already explains the checker false positive. The replay page now shows the correct-turns change as "+23 turns" instead of a percentage of a base of one. **The live site needs a rebuild and redeploy by the owner for this to show.**

3. **The repository did not lead to the entry, and the UI had a decorative side border.** A judge who opens the repo first found no link to the post or the live pages. The warning banner on both pages had a thick left accent border.
   Fixed: README links the published post, the replay and the live demo at the top. The banner keeps its colour and loses the side border.

Also done in this pass, from the bug hunt (`BUGHUNT.md`): two money parsing defects and one attribute size defect, each with a regression test. Tests went from 134 to 139.

### Scores after

| Judge | 1 | 2 | 3 | Mean |
|---|---|---|---|---|
| A | 8.5 | 8.5 | 8.0 | 8.3 |
| B | 8.0 | 8.0 | 8.5 | 8.2 |
| C | 7.5 | 8.0 | 8.0 | 7.8 |
| **Mean** | **8.0** | **8.2** | **8.2** | **8.1** |

These assume the owner pastes the two `POST.md` changes into DEV. Without that, the post judges read is unchanged and only the repository and (after redeploy) the replay page improve.

The largest remaining gain is criterion 1 for judge C: a screenshot of Dashboards > AI Agents > Tools filtered to v1, showing the tool errors. That needs a Sentry sign-in, so it is an owner step. Estimated effect: criterion 1 from 8.0 to 8.5.

### Claims checked against the code and the results file

Every number in `POST.md` was recomputed from `docs/results.json` (the published run, 23 Dec 2026, `meta-llama/llama-3.3-70b-instruct` via OpenRouter) or from the source:

- Totals table, run-by-run 1/0/0 and 7/10/7, the 3.46 s ledger turn, the v1 ledger answer and its tool result, the venue failure and its error message: match.
- 8 v1 tool errors and 3 v2 tool errors; all three v2 errors are `null` arguments: match.
- 16 successful v1 `search_guests` calls averaging 51 ms (50.9): match. v1 model call median about 1.4 s (1.39): match. Tool time 0.7% of v1 latency (817 ms of 122.71 s): match.
- Context ledger 445 / 686 / 48 / 13,814 and 92%: match. Hotel rooms 8,449 / 14,327 / 14,500 and stale 5,934 of 7,231; v2 3,551 / 5,649 / 3,975 and stale 17: match.
- Worst model call 55,837 input tokens in `catering-cost`: match. 1,037,790 tokens in total: match.
- Six of nine agreed amounts written in lakh or L, including the four largest; the v1 sum 3,88,031.50; the real total 35,38,000: match (`src/data.ts`).
- 57,360 comparisons (240 x 239, `findDuplicatesPairwise` compares both orders): match.
- "About 500 lines in one file": `src/agent.ts` is 512 lines. `@sentry/node` 11.29.0: pinned in `package.json`.
- Not checkable here: the Sentry cost figures ($0.47, $0.077) and the 29 / 6 counts from the Sentry search. They come from the owner's Sentry project; the 29 agrees with the results file.

### Fresh clone check

Cloned `main` from GitHub into an empty folder (Node 22.24): `npm start` installs and serves the demo on 127.0.0.1:4317 with the mock model; `npm test` passes; `npm run demo` prints both tables; `npm run build:static` writes `dist-static/` with all 12 images the post embeds. Re-run after this pass's commits: see `BUGHUNT.md`, round 5.

### Demo video

Not required. The rules ask for "a video or a working link", and the post has two working links plus a clip. No script written.
