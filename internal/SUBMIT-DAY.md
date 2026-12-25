# Submit day checklist (all times IST)

The entry is already submitted: the DEV post went live on 23 Dec, 10:11 PM. Nothing new is submitted. What is left is three edits to that post and one redeploy. Do not publish a second post, change the title or slug, or unpublish.

**Redeploy needed: yes.** Checked 25 Dec, 3:40 PM: the live site still serves the 23 Dec build. /replay shows "+2300.0%" and no "16,465 tok", the demo banner has no retry sentence, and `/shots/demo-replay.gif` is the old 4.3 MB clip.

**Hard deadline: Mon 28 Dec 2026, 1:29 PM IST** (27 Dec, 11:59 PM PST). Last edit by 12:00 PM.

| When | Step (minutes) | Done when |
|---|---|---|
| Fri 25 Dec, by 9:00 PM | Sign in to DEV, make the three pastes in `internal/SUBMISSION.md`. Never paste the front matter. Save. (15) | Saved |
| Fri 25 Dec, by 9:00 PM | Reply to raju_dandigam's comment in your own words. (5) | Replied |
| Sat 26 Dec, by 6:00 PM | Pull `main`, run `npm test`. (3) | 140 pass |
| Right after | `npm run build:static`, then `npx wrangler deploy --assets dist-static --name shaadi-desk --compatibility-date 2026-12-23` (5) | Wrangler prints the URL |
| Right after | Open /replay: "+23 turns", first turn's v1 top span "16,465 tok". Open `/shots/demo-replay.gif`: about 0.8 MB. Open `/shots/shot-07-v1-venue-check-failed-call.jpg`: loads. (3) | All four right |
| Sun 27 Dec, 8:00 PM | Private window, logged out: open the post. Tags include `sentrychallenge`, all 12 images load, clip plays, the three pastes are there. (5) | Nothing broken |
| Sun 27 Dec, 8:05 PM | Phone: open the demo, tap "Venue availability and capacity"; open /replay. (3) | Both render, banner mentions retrying |
| Sun 27 Dec, 8:10 PM | Open the GitHub link from the post; no `.env` in the file list. Reply to any new comments. (5) | Checked |
| Mon 28 Dec, 12:00 PM | Last edit. Leave the post alone after this. | |
| Mon 28 Dec, 1:29 PM | Entry closes. | |

If something breaks after 12:00 PM on 28 Dec, fix only a broken image or link, and only before 1:29 PM.
