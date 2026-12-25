# Submit day checklist (all times IST)

The entry is already published (23 Dec, 10:11 PM). Nothing new is submitted; this is the edit and redeploy window. Do not publish a second post, change the title or slug, or unpublish.

**Redeploy needed: yes.** On 25 Dec the live site still served the 23 Dec build (replay shows "+2300.0%" and "26,783 tok"; the new replay clip is not there yet).

**Hard deadline: Mon 28 Dec 2026, 1:29 PM IST** (27 Dec, 11:59 PM PST). Last edit by 12:00 PM.

| When | Step | Done when |
|---|---|---|
| Fri 25 Dec, by 9:00 PM (latest Sat 9:00 PM) | Sign in to DEV, make the three pastes in `internal/SUBMISSION.md`. Never paste the front matter. Save. | Saved |
| Fri 25 Dec, by 9:00 PM (latest Sat 9:00 PM) | Reply to raju_dandigam's comment in your own words. | Replied |
| Sat 26 Dec, by 6:00 PM | Pull `main`. Run `npm test`. | 140 pass |
| Sat 26 Dec, by 6:00 PM | Redeploy: `npm run build:static`, then `npx wrangler deploy --assets dist-static --name shaadi-desk --compatibility-date 2026-12-23` | Wrangler prints the URL |
| Right after | Open /replay. Correct turns reads "+23 turns"; first turn's v1 top span reads "16,465 tok". Open `/shots/demo-replay.gif`: it shows "+23 turns" and is about 0.8 MB. | All three right |
| Sun 27 Dec, 8:00 PM | Private window, logged out: open the post. Submission line, tags `devchallenge` and `sentrychallenge`, all 12 images load, clip plays. | No broken image |
| Sun 27 Dec, 8:10 PM | "Traces and Screenshots" has the index table; totals say "(0 when read by hand, see below)"; headcount section has "The turn took two model calls". | All three present |
| Sun 27 Dec, 8:15 PM | On a phone: open the demo, tap "Venue availability and capacity"; open /replay. | Both render, banner mentions retrying |
| Sun 27 Dec, 8:20 PM | Open the GitHub link from the post. README shows post and live links. No `.env` in the file list. | Checked |
| Sun 27 Dec, 8:25 PM | Reply to any new comments. | Replied |
| Mon 28 Dec, 12:00 PM | Last edit. After this, leave the post alone. | |
| Mon 28 Dec, 1:29 PM | Entry closes. | |

If something breaks after 12:00 PM on 28 Dec, fix only a broken image or link, and only before 1:29 PM.
