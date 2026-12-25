# Submit day: Sunday 27 Dec 2026 (IST)

The entry is already published (23 Dec, 10:11 PM IST). This day is the last check, not a first submission. **A redeploy of the live site is needed** (see OWNER-TODO, 26 Dec); the 8:38 PM row checks it happened. Do not publish a second post: only the first entry counts.

**Hard deadline: Monday 28 Dec 2026, 1:29 PM IST** (27 Dec, 11:59 PM PST). Stop editing by 12:00 PM.

| Time (IST) | Step | Done when |
|---|---|---|
| Sun 8:00 PM | Pull `main`. Run `npm test`. | 140 pass |
| 8:10 PM | Open the post logged out (private window): https://dev.to/abhishek_br/my-wedding-agent-got-0-of-30-answers-right-and-almost-every-span-was-green-40de | Loads, no edit banner |
| 8:15 PM | First line reads "This is a submission for the Sentry Agent Tracing Challenge" with the link. Tags show `devchallenge` and `sentrychallenge`. | Both tags visible |
| 8:20 PM | Scroll the whole post. All 12 images load, the clip plays. | No broken image |
| 8:25 PM | Search the page for `[[`, `TODO`, `CHECK`. | None found |
| 8:30 PM | "Traces and Screenshots" has the index table (step 1 of OWNER-TODO). Totals table says "(0 when read by hand, see below)". The headcount section has the line "The turn took two model calls". | All three present |
| 8:35 PM | Open https://shaadi-desk.abhishekbr.workers.dev and click "Venue availability and capacity". The banner mentions that the mock keeps retrying. Open /replay and pick a task. | Both render |
| 8:38 PM | **Redeploy check.** On /replay the Correct turns change reads "+23 turns" and the first turn's v1 top span reads "16,465 tok". If it still says "+2300.0%", the 26 Dec redeploy did not happen: do it now (OWNER-TODO), then check one image URL from the post. | Both read correctly |
| 8:40 PM | Open the GitHub link from the post. README shows the post and live links at the top. No `.env` in the file list. | Checked |
| 8:45 PM | Look at every screenshot once more for an org slug, email, DSN or API key you do not want public. | None visible |
| 8:50 PM | Reply to any new comments in your own words. | Replied |
| Mon 28 Dec, 12:00 PM | Last moment for any edit. After this, leave the post alone. | |
| Mon 28 Dec, 1:29 PM | Entry closes. | |

If something breaks after 12:00 PM on 28 Dec, fix only a broken image or link, and only before 1:29 PM.

What not to do: do not change the title or the URL slug, do not unpublish and republish, do not change numbers that are not wrong.
