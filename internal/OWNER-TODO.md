# Owner to-do

## Changes on the official pages (checked 24 Dec 2026, 23:20 IST)

No change to dates, criteria, required elements or eligibility since the notes of 23 Dec. Deadline is still **27 Dec 2026, 11:59 PM PST = 28 Dec 2026, 1:29 PM IST**. Two points worth knowing that the earlier notes did not stress:

- The official rules say development must have started during the entry period (from 9 Dec). The first commit here is 23 Dec, so this is fine.
- An entry that breaks your employer's policies is ineligible. If you are employed, check once.

The rules do not say whether edits after the deadline count. Finish every edit to the post before 28 Dec, 12:00 PM IST.

## Steps, in order (all times IST)

**Fri 25 Dec, by 9:00 PM: update the live DEV post (15 min).** The post is already published; these are edits.
1. Open the post's edit page on DEV.
2. Replace the whole "## Traces and Screenshots" section with the one in `POST.md` (the screenshot index and the three "How to find" lines).
3. In the totals table, change the cell `1 of 30` to `1 of 30 (0 when read by hand, see below)`.
4. Save, then open the post logged out and check the table and images.

**Fri 25 Dec, by 9:00 PM: reply to the one comment (5 min).** raju_dandigam suggested a tool-level invariant (`paid_total <= agreed_total`). Reply in your own words. Replies keep the post active, and ties are broken by positive reactions.

**Sat 26 Dec, by 6:00 PM: optional, one more Sentry screenshot (20 min).** The strongest gain left for judging criterion 1. Sign in to Sentry, Dashboards > AI Agents > Tools, environment `bench`, filter `gen_ai.agent.name:shaadi-desk-v1`, time range covering 23 Dec. Crop out org slug and email. Add it under "Bonus", "Broken tool calls", with one caption line. Do not describe a screen you did not see.

**Sat 26 Dec: optional, check the "tokens" mystery (10 min).** The post says attributes named `agent.context.tokens.*` never arrived. One cause worth checking: Sentry's server-side data scrubbing, which treats keys containing words like "token" as sensitive. Look at Project Settings > Security & Privacy. If that is the cause, one sentence in "What I did not expect" saying so makes the finding complete. If not sure, leave the post as it is.

**Sat 26 Dec: optional, redeploy the live site (10 min).** Makes the replay page show "+23 turns" instead of "+2300.0%" and drops the banner side border. Pull `main`, then:

```bash
npm run build:static
```

```bash
npx wrangler deploy --assets dist-static --name shaadi-desk --compatibility-date 2026-12-23
```

Afterwards open one image URL from the post, for example `/shots/shot-07-v1-venue-check-failed-call.jpg`, and check it still loads. Every image in the post is served from this site.

**Sat 26 Dec: decide about `internal/` (2 min).** The repository is public and the post links it. `internal/` holds these working notes, including judge-style scoring. You removed working notes from the repository on 23 Dec. If you want them out again:

```bash
git rm -r --cached internal && echo "internal/" >> .gitignore && git commit -am "Keep working notes out of the repository" && git push
```

**Sun 27 Dec, 8:00 PM: final check (10 min).** Follow `internal/SUBMIT-DAY.md`.

**Mon 28 Dec, 1:29 PM: entry closes.** No edits after 12:00 PM.

**Thu 7 Jan 2027: winners announced.** Watch the email on your DEV profile for 10 business days after. The affidavit and tax information are due within 7 business days of the first email. The rules give a W-9 only as an example; as a non-US resident, ask the organisers which form applies.
