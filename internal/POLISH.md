# Polish pass

## 24 Dec 2026, 23:20 IST to 23:22 IST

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

Cloned `main` from GitHub into an empty folder (Node 22.24): `npm start` installs and serves the demo on 127.0.0.1:4317 with the mock model; `npm test` passes; `npm run demo` prints both tables; `npm run build:static` writes `dist-static/` with all 12 images the post embeds. Re-run on the pushed fixes: same result, 139 tests (see `BUGHUNT.md`).

### Demo video

Not required. The rules ask for "a video or a working link", and the post has two working links plus a clip. No script written.

## 25 Dec 2026: independent judge review

### Rules re-checked

All three official pages were read again on 25 Dec 2026 (UTC). Last updated dates are unchanged: challenge page 17 Dec, contest rules 7 Dec (UTC timestamp; the brief's 8 Dec is the same edit in IST), official rules 16 Dec. Deadline, prizes, the three judging criteria, the tie break by positive reactions, the excluded countries (India not among them), no entry fee and "Use of AI is allowed as long as all other rules are followed" all match `BRIEF.md`. No closure, extension or change notice. Nothing blocks the entry.

The live post, read through the DEV API on 25 Dec: `edited_at` is empty, 0 reactions, 1 comment. The `POST.md` changes from 24 Dec are **not live yet**: the live "Traces and Screenshots" section is still one sentence and the totals cell still reads `1 of 30`. Apart from those two changes and the front matter, the live body matches `POST.md` line for line.

### The first two minutes, as a judge

Read from the DEV post, then the links in it, on a desktop screen.

| Time | What the judge sees | Verdict |
|---|---|---|
| 0:00 to 0:15 | Title, the submission line, the agent's confident wrong answer | Strong hook. The quote with "₹-1,21,975.20 is still due" sells the problem in one line. |
| 0:15 to 0:35 | First Sentry screenshot: a green trace with the wrong tool output | Exactly what criterion 1 asks for, on the first screen. |
| 0:35 to 1:10 | What I Built, data, model, harness, how it was measured | Clear. Long for a judge skimming 100 entries. |
| 1:10 to 1:30 | The replay clip (4.3 MB GIF from the workers.dev site) | Loads in about a second on broadband. Slow on mobile data. |
| 1:30 to 2:00 | Clicks the replay link (loads in 0.3 s) and the demo link (1.8 s), then "Venue availability and capacity" | Both work, no console errors. On the demo, v1 answers the venue question **correctly**, which contradicts the post unless the judge reads the banner. |

### Points lost, by criterion (live post and live site as they are today)

**1. Meaningful use of Sentry Agent Tracing: 8.0**
- The post says error status "is what makes it show up in the Tools dashboard" but shows no Tools dashboard (owner step, needs a Sentry sign in).
- The context ledger screenshot is from a trace sent after the rename, not from the benchmark run. The post says so honestly, but a judge still sees the key custom attribute only on a later trace.
- "What I did not expect" leaves the dropped `agent.context.tokens.*` attributes unexplained. A Sentry engineer judging will suspect server side data scrubbing of keys containing "token". The owner can confirm in Project Settings > Security & Privacy (already in OWNER-TODO).
- No Models dashboard view; cost appears on one span screenshot only.

**2. How clearly the traces are explained: 7.5**
- The required "Traces and Screenshots" section is one sentence on the live post (fix waiting in `POST.md`).
- Title says 0 of 30, live table says 1 of 30 (fix waiting in `POST.md`).
- **New:** the heading "A headcount cost 16,378 input tokens" sits on a table whose rows add up to 14,993. Both numbers are right (16,378 is the whole turn, 14,993 is its second model call), but the post never says so. A judge who adds the rows sees a mismatch.
- **New:** on the replay page the root span of every turn showed a token figure larger than the turn's real total, for example "26,783 tok" over a turn whose header says 16,378 in and 87 out. The root label summed the bars, and a tool's bar is an estimate of text that is counted again in the next model call's input.
- The replay totals still show "+2300.0%" for correct turns on the live site (fixed in the repo on 24 Dec, needs a redeploy).
- A 17 minute read. Not a rule problem; a skim risk.

**3. Originality and creativity: 8.0**
- The setting (an Indian wedding, lakh and crore amounts, WhatsApp quotes) and the "green but wrong" angle are distinctive.
- A before/after benchmark of two agent versions is a common entry shape.
- The mock demo shows v1 right on 8 of 10 sample questions, which blunts the story for a judge who tries the demo before reading.

**Score before this pass: 7.8** (8.0, 7.5, 8.0).

### Fixed in this pass

1. **Replay and demo root span label** (`docs/trace.js`). On the token scale the root span now shows the turn's real total (input plus output tokens), so it agrees with the numbers above it: 16,465 tok for the turn above, not 26,783. Bar lengths are unchanged. Each tool span's token value now has a tooltip saying it is an estimate from the result's length and is counted again in the next model call. Regression test added: `labels a turn's root span with its real token count, not the sum of the bars`.
2. **Mock banner on the demo** (`web/app.js`). One more sentence: the mock keeps retrying a failed tool until it works, so v1 often ends up right there, and the real model often did not retry, with a pointer to Run replay. No run figures are hard coded, so it cannot go stale.
3. **Headcount paragraph** (`POST.md`). One sentence before the table: the turn took two model calls, 1,385 input tokens to ask for the guest list and 14,993 for the call that read it, and the table is the second call. Checked against `docs/results.json` (all three v1 runs are identical). **Owner pastes this into DEV** (OWNER-TODO).
4. README test count updated to 140.

Checks after the fixes: `npm test` 140 pass, 0 fail; `npm run typecheck` clean; `npm run build:static` builds; both static pages loaded in Chromium with no console errors; replay root labels read "16,465 tok" and "3,390 tok" for the first turn, matching the stats above them; the replay totals show "+23 turns".

All post figures checked again against `docs/results.json` where they touch the changes: the 8 v1 and 3 v2 tool errors and which ones were retried; v1's three `null` argument failures with no retry and v2's three with a correct retry; 41,272 result characters for the sangeet search; 1 of 30 v1 turns marked correct.

### Score after

| Criterion | Live today | After the owner pastes the three `POST.md` edits and redeploys |
|---|---|---|
| 1. Meaningful use of Sentry Agent Tracing | 8.0 | 8.0 (8.5 with a Tools dashboard screenshot) |
| 2. How clearly the traces are explained | 7.5 | 8.5 |
| 3. Originality and creativity | 8.0 | 8.2 |
| **Mean** | **7.8** | **8.2** |

Without the owner's edit and redeploy, judges see none of this: the post on DEV and the site on workers.dev are what get judged.

### Risks left

- The live post is unedited. The three edits are the biggest gain left and take about 15 minutes.
- The live site still runs the 23 Dec build. A redeploy is needed for "+23 turns", the root span label, the banner sentence and the banner without a side border. Every image in the post is served from that site, so check one image URL after deploying.
- 0 reactions. Ties go to positive reactions; replying to the open comment keeps the post visible.
- The Sentry figures not checkable from the repository ($0.47, $0.077, the 29 and 6 searches) rest on the owner's Sentry project.

## 25 Dec 2026: final readiness pass

- Official pages read again: no change (see the top of `OWNER-TODO.md`).
- Walked the submission as the owner will: every field is listed with its status in `SUBMISSION.md`. Title 75 characters, 4 tags, disclosure is the last line, no login needed anywhere.
- Links: the post, the challenge page, the repository, the demo, /replay and all 12 post images return 200 logged out.
- Cold start in Chromium, desktop (1366 wide) and phone (iPhone 13): the live site loads with no console errors and no sideways scroll, but still shows the 23 Dec build ("+2300.0%", "26,783 tok", no retry sentence). The current build, served locally, shows "+23 turns", "16,465 tok" and the retry sentence, also with no errors. **Redeploy needed.**
- Fresh clone of `main`: `npm start` serves and `/api/chat` answers, `npm test` 140 pass, `npm run demo` prints the table, `npm run build:static` writes all 12 post images. README runs as written.
- Fixed: the replay clip in the post (`docs/shots/demo-replay.gif`) showed the old replay ("+2300.0%", summed root labels). Re-recorded from the current build in the same order (totals, sangeet-headcount, venue-check, hotel-rooms), same size and file name, 0.8 MB instead of 4.3 MB, which also helps judges on mobile data. Shows up with the redeploy.
- Fixed: the eight README screenshots in `docs/ui/` showed a mock replay and the old banner. Retaken from the current build.
- `POST.md`: two code fences now carry `plaintext`, as on the live post, so the only differences left are the front matter and the three pastes.
- Screenshots checked again for org slug, email, DSN or key: none. History and tracked files scanned for keys: only the fake DSNs in tests. No em or en dashes in any tracked text file.

## 25 Dec 2026, 3:40 PM IST: last readiness check

- Rules pages: unchanged (deadline, criteria, tie break, AI use allowed).
- Live post (DEV API): `edited_at` empty, so the three pastes are still waiting; the diff against `POST.md` is exactly those three plus the front matter. One comment, no reply.
- Live site: all pages and 12 images return 200 logged out, but it is still the 23 Dec build (live `demo-replay.gif` differs from the repository's). Redeploy still needed.
- Fresh clone of `main`: README commands run as written; 140 tests pass; typecheck clean; static build complete.
- Chromium, desktop and iPhone 13, local current build: "+23 turns", "16,465 tok", retry sentence, venue spans, no console errors, no sideways scroll. README screenshot matches.
- Secrets and dashes scan: clean. No code changes needed.
