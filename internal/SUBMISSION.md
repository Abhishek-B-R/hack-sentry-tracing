# Submission fields

The entry is the DEV post. There is no separate form: the post, its tags and the links in it are the whole submission. It was published on 23 Dec 2026, 10:11 PM IST. Do not publish a second post; only the first entry counts.

Checked 25 Dec 2026 against the live post (DEV API, logged out), the official pages and `POST.md`.

| Field | Final value | Limit or rule | Status |
|---|---|---|---|
| Title | My wedding agent got 0 of 30 answers right, and almost every span was green | DEV allows 128 characters; this is 75 | Live, final. Do not change. |
| URL | https://dev.to/abhishek_br/my-wedding-agent-got-0-of-30-answers-right-and-almost-every-span-was-green-40de | | Live, opens logged out |
| Tags | `devchallenge, sentrychallenge, ai, typescript` | DEV allows 4; `sentrychallenge` is required | Live, final |
| First line | *This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02)* | Template | Live |
| What I Built | `POST.md` section of that name | Template | Live, final |
| Demo | Working links https://shaadi-desk.abhishekbr.workers.dev and /replay, plus the replay clip | "a video or a working link" | Live; links open with no login. Site needs the redeploy (see below). |
| Code | https://github.com/Abhishek-B-R/hack-sentry-tracing | Optional | Public, opens logged out |
| How I Traced My Agent with Sentry | `POST.md` section of that name | Template | Live, final |
| What the Traces Showed | `POST.md` section of that name | Template | Live. One line still to paste (headcount, below). |
| Traces and Screenshots | `POST.md` section of that name: index table and "How to find" lines | Required section | **Not live yet.** Live has one sentence. Owner pastes. |
| Bonus | `POST.md` section of that name | Optional | Live, final |
| Disclosure | *I used AI tools while building this and writing it up. The runs, traces and numbers are from my own Sentry project.* | FAQ allows AI use | Live, last line of the post |
| Test credentials | Not needed: nothing in the demo needs a login | Required only if a login is needed | Fine |
| Images | 12 files under https://shaadi-desk.abhishekbr.workers.dev/shots/ | | All 12 return 200 today |

## The three pastes still waiting (owner, signed in to DEV)

Paste only these parts. **Never paste the front matter at the top of `POST.md`**: it says `published: false` and would unpublish the post.

1. Replace the whole "## Traces and Screenshots" section with the one in `POST.md`.
2. In the totals table, change the cell `1 of 30` to `1 of 30 (0 when read by hand, see below)`.
3. Under "A headcount cost 16,378 input tokens", replace `The context ledger for the next model call, from the results file, shows what that did:` with `The turn took two model calls: 1,385 input tokens to ask for the guest list, then 14,993 for the call that read it. The context ledger for that second call, from the results file:`

After these three, the live body and `POST.md` (below its front matter) are the same text.
