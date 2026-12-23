# Owner checklist

Everything in this repository was built and tested without a Sentry account and without a real model. The code paths are tested offline, but nobody has yet looked at these traces in the Sentry UI. The steps below turn the draft in `POST.md` into a real submission.

**Deadline: 27 December 2026, 11:59 PM PST. That is 28 December 2026, 1:29 PM IST.** Aim to publish a day early. The rules do not allow edits to count after the deadline.

Rough time needed: 2 to 3 hours, most of it reading traces and writing the parts of the post marked `[[TODO]]`.

## 0. Check the offline build (2 minutes)

```bash
npm test
```

```bash
npm run demo
```

Expected: 134 tests pass. The demo prints a table for both agents using the scripted stand-in model. Those numbers are from the stand-in and must never appear in the post.

## 1. Create the Sentry project (10 minutes)

1. Sign up at https://sentry.io (the free plan includes tracing).
2. Create a project. Platform: **Node.js**. Name it anything, for example `shaadi-desk`.
3. Skip the setup wizard. Copy the **DSN** from Settings > Projects > your project > Client Keys (DSN).

## 2. Choose a model endpoint (10 minutes)

Any OpenAI-compatible chat completions endpoint that supports tool calling works. The challenge story is stronger with an open-weight model.

What matters when choosing:

- **Tool calling support.** The model must return `tool_calls`. Llama 3.3 70B, Qwen 2.5 72B and similar do.
- **Token limits.** The v1 agent is wasteful on purpose. With the default 240 guests, one v1 task used roughly 94,000 input tokens across its model calls on the stand-in model, and single requests reach about 15,000 tokens. Free tiers with a small tokens-per-minute cap will return 429 errors. The client retries those, but a paid key with a few rupees of credit is far less painful. If you must use a tight free tier, set `GUEST_COUNT=80` and `BENCH_DELAY_MS=5000` and say so in the post.
- **Context window.** At least 32k tokens.

Options that fit: OpenRouter, Together, Fireworks, Groq (paid tier), or a local Ollama (`LLM_BASE_URL=http://localhost:11434/v1`, any key).

## 3. Configure (5 minutes)

```bash
cp .env.example .env
```

Fill in `.env`:

```
SENTRY_DSN=<your DSN>
LLM_BASE_URL=<for example https://openrouter.ai/api/v1>
LLM_MODEL=<for example meta-llama/llama-3.3-70b-instruct>
LLM_API_KEY=<your key>
```

Optional but recommended, so cost shows up even if Sentry does not know your model's price. Use the per-million-token prices from your provider's pricing page:

```
LLM_PRICE_INPUT_PER_MTOK=<number>
LLM_PRICE_OUTPUT_PER_MTOK=<number>
```

`.env` is git-ignored. Never commit it, and never paste the key or the DSN into the post or a screenshot.

## 4. Smoke test one question (5 minutes)

```bash
npm run ask -- --mode before "Is Lakeview Lawns free on 14 February 2027?"
```

Then open Sentry > **Explore > Traces** (environment `cli`). Within a minute you should see one trace whose root is `invoke_agent shaadi-desk-v1`, with `chat ...` and `execute_tool ...` children.

If nothing arrives:

- Run again with `SENTRY_DEBUG=1` in front of the command and read what the SDK prints.
- Check that the DSN has no quotes or trailing spaces.
- Check the project and environment filters at the top of the Sentry page (set environment to All).

If the model call fails, the command prints the provider's error. A 401 means the key, a 404 usually means the model id or a base URL missing `/v1`.

## 5. Run the benchmark (10 to 30 minutes)

```bash
npm run bench -- --repeat 3 --publish
```

This runs all eight tasks (ten turns) on both agents, three times, and writes:

- `bench-results/<model>-<timestamp>.md` and `.json`: the tables for the post
- `docs/results.json`: data for the replay page (`--publish` does this)

Benchmark traces go to the Sentry environment `bench`.

If a run dies halfway (rate limit, network), run it again. If it prints a `warning:` line (failed model requests, or token counts the endpoint did not report), fix the cause and rerun instead of quoting it. Use only one complete run for the numbers in the post. To redo one task: `npm run bench -- --task venue-check`.

**Read the per-turn table before going further.** The draft post expects certain things from v1. Check each one against your real run:

| Draft expects in v1 | If your run differs |
|---|---|
| `ledger-totals` and `budget-check` are wrong (`ok` = NO) with 0 tool errors | This one is deterministic (the tool is wrong), so it should hold unless the model ignored the tool. |
| `venue-check` has tool errors | A model may guess `DD-MM-YYYY` first time, or give up after one failure. Describe what yours did. The swallowed error message is still on the span if any call failed. |
| `sangeet-headcount` and `hotel-rooms` use far more input tokens than in v2 | Should hold. The size comes from the tool, not the model. |
| v2 is correct everywhere | It may not be. If v2 gets something wrong, that goes in the post under "What the fixes did not fix". |

The post must follow your traces. Where they disagree with the draft, rewrite the draft.

## 6. Fill the numbers in `POST.md`

All from `bench-results/<your run>.md` unless marked Sentry.

| Placeholder | Where it comes from |
|---|---|
| N-01 | The `ledger-totals` v1 answer, from the `answer` field of that row in `bench-results/<your run>.json` or from the replay page. |
| N-02 | 35,38,000 minus the committed total in N-01. |
| N-03 | Per-turn table, `ledger-totals`, v1, latency. |
| N-04, N-05 | Your model id and provider. |
| N-06 | The `--repeat` value you used. |
| N-10 to N-35 | The Totals table, row by row: v1, v2, change. |
| N-40, N-64 | Sentry. See the search under SHOT-14. |
| N-41, N-42 | Sentry. `ledger_summary` span in a v1 `ledger-totals` trace: `gen_ai.tool.call.arguments` and `gen_ai.tool.call.result`. |
| N-43, N-44 | Sentry. v1 `venue-check` trace: count the red `execute_tool check_venue_availability` spans, and copy the `date` from each one's arguments. |
| N-45 | Sentry. Same trace: add `gen_ai.usage.input_tokens` of the `chat` spans that follow each failed tool span. |
| N-46, N-47 | Sentry. One failed span: `agent.tool.error_message` and `gen_ai.tool.call.result`. |
| N-48 | Sentry. Tools dashboard, v1, row for `check_venue_availability`. |
| N-49 | Per-turn table, `sangeet-headcount`, v1, tokens in. |
| N-50 | Sentry. `search_guests` span in that trace: `agent.tool.result_chars`. |
| N-51 to N-54 | Sentry. The `chat` span after that tool span: `agent.context.tokens.system`, `.tool_definitions`, `.user` plus `.assistant`, `.tool_results_current` plus `.tool_results_stale`. |
| N-55 | N-54 divided by that span's `gen_ai.usage.input_tokens`. |
| N-56 to N-58 | Per-turn table, `hotel-rooms`, v1, turns 1 to 3, tokens in. |
| N-59 | Sentry. v1 `hotel-rooms` turn 3, first `chat` span: `agent.context.tokens.tool_results_stale`. |
| N-60, N-61 | Sentry. Tools dashboard, v1, `search_guests` average duration, and one typical span. |
| N-62 | Sentry. A typical `chat` span duration. |
| N-63 | Totals table: v1 time inside tools divided by v1 latency. |
| N-65 to N-67 | Per-turn table, `hotel-rooms`, v2, turns 1 to 3, tokens in. |
| N-68 | Sentry. Same as N-59 for v2. |
| N-69, N-70 | Sentry. Explore > Traces, span search `gen_ai.operation.name:chat gen_ai.agent.name:shaadi-desk-v1`, sort by `gen_ai.usage.input_tokens` descending. |

With `--repeat 3` the per-turn table has three rows per turn, numbered in the `run` column. The replay page has a run picker for the same thing. Either quote one named repeat consistently or average them, and say which in the post.

## 7. Take the screenshots

Set the environment filter to `bench` for all of them. The agent views live in two places in Sentry. Menu names move around between releases; if you cannot find one, search the sidebar for "Agents".

- **Explore > Agents** : tabs for Conversations, Traces and LLM Calls.
- **Dashboards > AI Agents**: prebuilt Overview, Models and Tools dashboards.

To find a specific benchmark trace: each task run has the conversation id `bench-<run>-v1-<task>-r<n>` or `...-v2-...`. Search `gen_ai.conversation.id:*v1-venue-check*` in Explore > Traces, or pick it in the Conversations list.

| Shot | View | What must be visible |
|---|---|---|
| SHOT-01 | v1 `ledger-totals` trace, AI Spans / trace view | All spans green, `ledger_summary` selected with its result. |
| SHOT-02 | Any full v1 trace | The `invoke_agent` root with `chat` and `execute_tool` children. |
| SHOT-03 | A `chat` span detail | Model, input and output tokens, cost. |
| SHOT-04 | Dashboards > AI Agents > Overview | Both agents. |
| SHOT-05 | Dashboards > AI Agents > Models | Filter `gen_ai.agent.name:shaadi-desk-v1`, then again for v2. Two images or one side by side. |
| SHOT-06 | `ledger_summary` span detail, v1 | Arguments and result. |
| SHOT-07 | v1 `venue-check` trace | The run of red `check_venue_availability` spans. This is the strongest image; consider it for the cover. |
| SHOT-08 | One failed `check_venue_availability` span | `error.type`, `agent.tool.error_message`, `gen_ai.tool.call.result` in one frame. |
| SHOT-09 | Dashboards > AI Agents > Tools, v1 | Tool calls, tool errors, per-tool table. |
| SHOT-10 | v1 `chat` span after `search_guests` | The `agent.context.tokens.*` attributes. |
| SHOT-11 | Conversations, v1 `hotel-rooms` | The three turns. |
| SHOT-12 | v2 `venue-check` trace | Compare with SHOT-07. |
| SHOT-13 | Conversations, v2 `hotel-rooms` | Compare with SHOT-11. |
| SHOT-14 | Explore > Traces, span search | Query: `gen_ai.operation.name:invoke_agent gen_ai.agent.name:shaadi-desk-v1 eval.correct:false`. Add `!span.status:internal_error` if needed to exclude errored runs. The count is N-40. The same query with v2 gives N-64. |
| SHOT-15 | Conversations list | Optional. |

Screenshot hygiene: crop out your organisation slug, email and avatar if you prefer. Make sure no DSN or API key is visible. Use a browser zoom where attribute text is readable on a phone.

If a view does not exist on your plan or looks different from what the post describes, say what you used instead. Do not describe a screen you did not see.

## 8. Record the demo (10 minutes)

```bash
npm start
```

Open http://localhost:4317 (or the port set in `PORT`). Web demo traces go to the environment `demo`.

Suggested 60 to 90 second recording (OBS, Loom, or QuickTime):

1. Leave **Run** on "Both, side by side". Click "Venue availability and capacity". v1 shows three red spans, each with the real error and the "Tool call failed" the model got instead. v2 shows none.
2. Click "Committed, paid and due". v1 is marked wrong with every span green.
3. Open one `chat` span to show where its input tokens came from.
4. Switch to Sentry and open the matching traces.

Upload to YouTube (unlisted is fine) and embed it in the post with `{% embed <url> %}`.

## 8b. Optional: host the demo as a working link

The challenge accepts "a video or a working link". This builds a folder that needs no server, no key and no account. The demo in it runs the real harness and tools in the visitor's browser on the scripted mock model, sends no traces, and says so on the page.

```bash
npm run build:static
```

```bash
npx wrangler deploy --assets dist-static --name shaadi-desk --compatibility-date 2026-12-23
```

Nothing has been deployed. The second command asks you to log in to Cloudflare and publishes a public URL, so look at `dist-static/` first. Its replay page shows `docs/results.json` if you have published a real run (step 5), and otherwise a mock run under a warning banner. Rebuild after step 5.

## 9. Optional: publish the code and the replay page

The rules do not require a public repository, but judges like to click through.

1. Check once more that `.env` is not tracked: `git status` should not list it.
2. Commit the real run: `docs/results.json` and the `bench-results/` files for the run you quoted.
3. Make the repository public (Settings > General > Danger Zone > Change visibility).
4. Settings > Pages > Deploy from a branch > `main`, folder `/docs` (or skip this and use step 8b). The replay page appears at `https://<user>.github.io/<repo>/`.
5. Put both links in the post.

## 10. Write the parts only you can write

Search `POST.md` for `[[TODO` and `[[CHECK`. The ones that matter most to the judges:

- **"What I did not expect"**: one real surprise from your traces. Judging criterion two is how clearly the traces are explained, and a finding that the draft could not have predicted is the best proof you read them.
- **"What the fixes did not fix"**: be straight about limits.
- **The title**: three options are at the bottom of `POST.md`, each with the evidence it needs.

Then read the whole post aloud once and change anything that does not sound like you.

## 11. Publish on DEV

1. Go to https://dev.to/new. Use the submission template linked from the challenge page (https://dev.to/challenges/sentry-2026-12-02) or paste `POST.md`.
2. Delete the instruction comment at the top and the title notes at the bottom.
3. Upload each screenshot with the image button and replace the matching `[[SHOT-xx]]` with the markdown it gives you. Add a one-line caption under each.
4. Confirm the tags include **`devchallenge`** and **`sentrychallenge`**. Without both, the entry is not counted.
5. Confirm the first line is still: `*This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02)*`
6. Search the editor for `[[`. Nothing may remain.
7. Preview, set `published: true`, publish.
8. Open the published post logged out and check that images and the embed load.

The rules require the work to be your own and created for this challenge, and one account per person. Team entries must list teammates in the post; this is a solo entry.

## Things that are not verified

- How the spans render in the Sentry UI (AI Spans view, Conversations, dashboards). The attribute names follow Sentry's documentation for `@sentry/node` 11.29.0 and are checked by tests against the real SDK with an in-memory transport, but no real ingest has happened.
- Whether Sentry prices your model automatically. If the cost column is empty, set the two `LLM_PRICE_*` variables and rerun.
- How any real model behaves on these tasks. The scripted stand-in follows one plausible policy. Yours will differ, and that difference is the content of the post.
- Sentry may truncate very long message attributes on ingest. The agent already caps them at 20,000 characters. If a transcript looks cut off in the UI, say so in the post instead of working around it.
