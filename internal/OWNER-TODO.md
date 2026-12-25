# Owner to-do

## Decisions made without asking (25 Dec 2026, 3:45 PM IST)

- **Commit 8eb5490 on `main` carries a co-author trailer naming an AI tool.** History on `main` was not rewritten, because that needs a force push to a public branch. A newer commit now sits on top, so the repository front page no longer shows it. The post's last line already discloses AI tool use, so this is consistent with the disclosure. If you want it gone anyway, that is your call and needs a force push; otherwise do nothing.
- **No changes to the app, tests or `POST.md` in this pass.** Everything checked matched; only the notes changed.

## Final pass, 25 Dec 2026, 3:40 PM IST: same state, owner steps still open

Rules pages read again: deadline (27 Dec, 11:59 PM PST = **28 Dec, 1:29 PM IST**), the three criteria, the tie break and "Use of AI is allowed" are unchanged. Live post: still not edited, 0 reactions, the one comment still unanswered. Live site: still the 23 Dec build, so **the redeploy is still needed**. Fresh clone of `main`: `npm start` serves and answers, `npm test` 140 pass, typecheck clean, `npm run demo` prints, `npm run build:static` writes all 12 post images. The current build, served locally, shows "+23 turns", "16,465 tok" and the retry sentence on desktop and phone with no console errors, and the README screenshot matches it. No keys in files or history, no `.env` tracked, no em or en dashes. Next steps: `internal/SUBMIT-DAY.md`.

## Final readiness pass, 25 Dec 2026: rules unchanged, no blocker

All three official pages read again on 25 Dec 2026 (UTC). Same deadline (**Mon 28 Dec 2026, 1:29 PM IST**), same required elements, same three judging criteria and tie break, no entry fee, India not excluded, no closure or extension notice. The live post is still unedited (0 reactions, 1 unanswered comment) and the live site still serves the 23 Dec build.

New in this pass: the replay clip in the post (`/shots/demo-replay.gif`) was re-recorded from the current build, so after the redeploy it shows "+23 turns" like the replay page does, and it is 0.8 MB instead of 4.3 MB. The post links the same file name, so nothing in the post changes. The README screenshots were refreshed too. Field by field status: `internal/SUBMISSION.md`. Times: `internal/SUBMIT-DAY.md`.

## Rules re-checked 25 Dec 2026: no change, no blocker

All three official pages were read again. Same deadline (**28 Dec 2026, 1:29 PM IST**), same criteria, no entry fee, India not excluded, no closure or extension notice. The live post is still unedited: none of the fixes below are visible to judges until you paste them and redeploy.

## Changes on the official pages (checked 24 Dec 2026, 23:20 IST)

No change to dates, criteria, required elements or eligibility since the notes of 23 Dec. Deadline is still **27 Dec 2026, 11:59 PM PST = 28 Dec 2026, 1:29 PM IST**. Two points worth knowing that the earlier notes did not stress:

- The official rules say development must have started during the entry period (from 9 Dec). The first commit here is 23 Dec, so this is fine.
- An entry that breaks your employer's policies is ineligible. If you are employed, check once.

The rules do not say whether edits after the deadline count. Finish every edit to the post before 28 Dec, 12:00 PM IST.

## Steps, in order (all times IST)

**Fri 25 Dec, by 9:00 PM: update the live DEV post (20 min).** The post is already published; these are edits.
1. Open the post's edit page on DEV.
2. Never paste the front matter at the top of `POST.md` (it says `published: false`). Replace the whole "## Traces and Screenshots" section with the one in `POST.md` (the screenshot index and the three "How to find" lines).
3. In the totals table, change the cell `1 of 30` to `1 of 30 (0 when read by hand, see below)`.
4. Under "A headcount cost 16,378 input tokens", replace the line `The context ledger for the next model call, from the results file, shows what that did:` with the line from `POST.md` that starts `The turn took two model calls:`. Without it the table under that heading adds up to 14,993, not 16,378.
5. Save, then open the post logged out and check the tables and images.

**Fri 25 Dec, by 9:00 PM: reply to the one comment (5 min).** raju_dandigam suggested a tool-level invariant (`paid_total <= agreed_total`). Reply in your own words. Replies keep the post active, and ties are broken by positive reactions.

**Sat 26 Dec, by 6:00 PM: optional, one more Sentry screenshot (20 min).** The strongest gain left for judging criterion 1. Sign in to Sentry, Dashboards > AI Agents > Tools, environment `bench`, filter `gen_ai.agent.name:shaadi-desk-v1`, time range covering 23 Dec. Crop out org slug and email. Add it under "Bonus", "Broken tool calls", with one caption line. Do not describe a screen you did not see.

**Sat 26 Dec: optional, check the "tokens" mystery (10 min).** The post says attributes named `agent.context.tokens.*` never arrived. One cause worth checking: Sentry's server-side data scrubbing, which treats keys containing words like "token" as sensitive. Look at Project Settings > Security & Privacy. If that is the cause, one sentence in "What I did not expect" saying so makes the finding complete. If not sure, leave the post as it is.

**Sat 26 Dec, by 6:00 PM: redeploy the live site (10 min). Recommended, no longer optional.** The live site still runs the 23 Dec build. A redeploy makes the replay page show "+23 turns" instead of "+2300.0%", makes the top span of each turn show the turn's real token total (it showed a larger summed figure, for example 26,783 over a turn of 16,465), adds one sentence to the demo banner explaining why v1 often gets the mock questions right, drops the banner side border, and serves the re-recorded replay clip that the post embeds. Pull `main`, then:

```bash
npm run build:static
```

```bash
npx wrangler deploy --assets dist-static --name shaadi-desk --compatibility-date 2026-12-23
```

Afterwards open one image URL from the post, for example `/shots/shot-07-v1-venue-check-failed-call.jpg`, and check it still loads. Every image in the post is served from this site. Then open /replay: the Correct turns row should say "+23 turns" and the first turn's v1 top span should say "16,465 tok".

**Decided 24 Dec 2026, 11:30 PM IST: `internal/` stays in the public repository.** Nothing to do.

**Sun 27 Dec, 8:00 PM: final check (10 min).** Follow `internal/SUBMIT-DAY.md`.

**Mon 28 Dec, 1:29 PM: entry closes.** No edits after 12:00 PM.

**Thu 7 Jan 2027: winners announced.** Watch the email on your DEV profile for 10 business days after. The affidavit and tax information are due within 7 business days of the first email. The rules give a W-9 only as an example; as a non-US resident, ask the organisers which form applies.
