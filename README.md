# Shaadi Desk

A wedding planning agent on an open-weight model, traced end to end with [Sentry Agent Tracing](https://docs.sentry.io/product/agents/).

It answers the questions a family actually asks while planning an Indian wedding: who has confirmed for the sangeet and what they eat, whether the venue is free and big enough, what dinner will cost, how much is committed, paid and still due.

The repo holds two versions of the same agent:

- **`shaadi-desk-v1`** (`before`): the first draft, kept with its bugs. It reports a ₹12 lakh venue as ₹12, retries one tool blind because it was never told what went wrong, and spends most of its tokens re-reading guest lists.
- **`shaadi-desk-v2`** (`after`): the same loop with the fixes the traces pointed to.

Both send the same spans to Sentry, so the two can be compared there by agent name. This is an entry for the DEV [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02).

- The write-up: [My wedding agent got 0 of 30 answers right, and almost every span was green](https://dev.to/abhishek_br/my-wedding-agent-got-0-of-30-answers-right-and-almost-every-span-was-green-40de)
- Replay of the real benchmark run, step by step: https://shaadi-desk.abhishekbr.workers.dev/replay
- The demo in your browser, on the scripted mock model: https://shaadi-desk.abhishekbr.workers.dev

## Run it

Needs Node 22.18 or newer. Nothing else: no build step, no database, no API key.

```bash
npm start
```

That installs dependencies on first run and opens the web demo at http://127.0.0.1:4317. With no configuration it uses a scripted mock model and sends no traces, so it works offline.

Other commands:

```bash
npm run demo
```

Runs the whole task set through both versions on the mock model and prints the comparison table. Offline.

```bash
npm run bench
```

The same run on the configured model, with traces sent to Sentry. Add `-- --mode after`, `-- --task venue-check`, `-- --repeat 3` or `-- --publish`.

```bash
npm run ask -- --mode before "What have we committed to vendors in total so far?"
```

One question from the terminal, with every step printed.

```bash
npm test
```

139 tests, all offline.

The demo asks v1 and v2 the same question and draws both turns as span waterfalls on one scale: token counts, cost when prices are set, failed spans in red with the error the model was never told, and a verdict for the sample questions. Bars can be sized by tokens or by time.

![v1 and v2 answering the venue question, on the mock model](docs/ui/demo-desktop-light.png)

```bash
npm run build:static
```

Writes `dist-static/`: the same demo and the replay page as plain files, with the agent running in the browser on the mock model. Host it anywhere static, for example `npx wrangler deploy --assets dist-static --name shaadi-desk --compatibility-date 2026-12-23`.

## Configure a model and Sentry

Copy `.env.example` to `.env` and fill in what you have. Every variable is optional.

| Variable | What it does |
|---|---|
| `SENTRY_DSN` | Turns tracing on. Without it the agent runs the same and sends nothing. |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` | Any OpenAI-compatible Chat Completions endpoint: OpenRouter, Groq, Together, Cerebras, a local Ollama. Without the first two, the mock model is used. `OPENAI_API_KEY` is only used together with `OPENAI_BASE_URL`, never sent to `LLM_BASE_URL`. |
| `LLM_PRICE_INPUT_PER_MTOK`, `LLM_PRICE_OUTPUT_PER_MTOK` | USD per million tokens. When set, cost is computed locally and sent to Sentry as `gen_ai.cost.*`. When unset, Sentry estimates cost from its own price list, if it knows the model. |
| `SENTRY_CAPTURE_CONTENT=false` | Keeps prompts, answers, tool arguments, tool results and error messages out of Sentry. Error codes are still sent. Token counts and timings are still sent. |
| `GUEST_COUNT`, `DATA_SEED` | Size and seed of the synthetic wedding. Default 240 guests. Lower the count for models with a small context window. |

The full list is in `.env.example`.

## How it is traced

There is no agent framework and no model SDK. The loop in `src/agent.ts` calls the model over `fetch`, so every span is created by hand in one place, `src/tracing.ts`, following Sentry's manual instrumentation guide.

```
POST /api/chat                          http.server    (web demo only)
  invoke_agent shaadi-desk-v1           gen_ai.invoke_agent
    chat <model>                        gen_ai.chat
      POST <provider>                   http.client    (automatic)
    execute_tool search_guests          gen_ai.execute_tool
    chat <model>                        gen_ai.chat
    execute_tool check_venue_availability   gen_ai.execute_tool   status: error
    ...
```

| Span | Standard attributes | This project's own attributes |
|---|---|---|
| `gen_ai.invoke_agent` | `gen_ai.agent.name`, `gen_ai.conversation.id`, `gen_ai.input.messages`, `gen_ai.output.messages` | `agent.mode`, `agent.turn`, `agent.stop_reason`, `agent.model_calls`, `agent.tool_calls`, `agent.tool_errors`, `agent.usage.*`, and for benchmark runs `eval.task_id`, `eval.correct`, `eval.expected`, `eval.detail` |
| `gen_ai.chat` | `gen_ai.request.model`, `gen_ai.response.model`, `gen_ai.provider.name`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, `gen_ai.usage.total_tokens`, cached and reasoning token counts when reported, `gen_ai.cost.*` when prices are set, `gen_ai.system_instructions`, `gen_ai.tool.definitions`, `gen_ai.input.messages`, `gen_ai.output.messages`, `gen_ai.response.finish_reasons` | `agent.step`, `agent.model.retries`, and the **context ledger**: `agent.context.size.system`, `.tool_definitions`, `.user`, `.assistant`, `.tool_results_current`, `.tool_results_stale` |
| `gen_ai.execute_tool` | `gen_ai.tool.name`, `gen_ai.tool.description`, `gen_ai.tool.call.arguments`, `gen_ai.tool.call.result`, span status, `error.type` | `agent.tool.attempt`, `agent.tool.repeat_of_failed_call`, `agent.tool.blocked_by_loop_guard`, `agent.tool.error_message`, `agent.tool.result_chars`, `agent.tool.result_size_est` |

Two of those are worth a sentence each:

- **The context ledger** splits each model call's real input token count by where the tokens came from. `tool_results_stale` is tool output from earlier turns of the conversation that is being sent again.
- **`gen_ai.tool.call.result` is exactly what the model was shown.** `agent.tool.error_message` is what really happened. In v1 the two differ, and that difference is the cause of the retry loop.

Each chat or benchmark task is one conversation (`Sentry.setConversationId`), so its turns line up in Sentry's Conversations view even though each turn is its own trace.

## What differs between v1 and v2

| | v1 (`before`) | v2 (`after`) |
|---|---|---|
| Rupee amounts | `parseFloat` after stripping `₹` and commas: "12 lakh" is 12 | A parser that knows lakh, crore, L, Cr and k, and refuses unreadable amounts |
| Tool errors shown to the model | Always "Tool call failed" | The error code and a message that says what to change |
| Venue date argument | Must be `DD-MM-YYYY`; the schema does not say so | Documented as `YYYY-MM-DD`, and common spellings are accepted |
| Headcounts | `search_guests` returns every matching guest with every field | `count_guests` returns numbers; `search_guests` takes `fields` and `limit` |
| Tool result format | Pretty-printed JSON | Compact JSON, capped |
| Earlier turns | Old tool results are re-sent in full | Old tool results are replaced by a one-line stub |
| System prompt | Includes the whole vendor catalog | Rules only |
| Duplicate guests | Pairwise scan of the whole list, re-run on every guest search | One pass with a map, computed once |
| Repeated failing calls | Allowed until the step limit | Blocked after two identical failures; the run stops after two blocks |

The switch is the `mode` passed to `Agent` and `buildTools`. The tracing code has no mode-specific branches.

## The tasks

Eight tasks, ten turns, in `src/tasks.ts`. Expected answers are computed from the dataset in code, not through the agent's tools, and a run is graded by checking that the expected numbers appear in the answer.

| Task | What it puts under the trace |
|---|---|
| `sangeet-headcount` | Does a headcount need every guest row in the context? |
| `venue-check` | The date argument, and what happens after the first failure |
| `ledger-totals` | A tool that returns a wrong number with a green status |
| `catering-cost` | A chain: headcount, quotes, arithmetic |
| `duplicates` | How long the duplicate scan takes |
| `hotel-rooms` | Three turns of one conversation: what gets re-sent |
| `cheapest-caterer` | Several tool calls in one step |
| `budget-check` | The ledger bug, one step removed from the question |

## The mock model

`src/model/mock.ts` is a scripted policy that stands in for a model so the demo and the tests run offline. It is the same policy for both versions: it looks at the tools it was offered and the results so far, and does not know which harness it is talking to. It is not a language model. Its token counts are estimates and its latency is near zero, so its numbers show that the pipeline works and nothing more. Mock runs sent to Sentry are filed under the environment `mock`.

## Layout

```
src/agent.ts              the tool loop, and the list of what differs between v1 and v2
src/tracing.ts            Sentry setup and every span attribute
src/tools/                guest, vendor, ledger, date and calculator tools, v1 and v2
src/model/                OpenAI-compatible client over fetch, and the mock model
src/data.ts               the synthetic wedding
src/tasks.ts              tasks, ground truth and the answer checker
src/bench.ts              runs every task in both versions and prints the table
src/server.ts, web/       the web demo (src/demo.ts is what it shares with the static build)
src/cli.ts                one question from the terminal
docs/                     static replay page for a benchmark run, and the trace view both pages share
docs/ui/                  screenshots of the interface
scripts/build-static.mjs  builds dist-static/, the demo and replay page with no server
test/                     139 offline tests, including the real SDK's envelopes
```

The write-up is in `POST.md`.

## Notes

- All guests, phone numbers and vendors are generated from a seed. None describes a real person or business.
- The web demo binds to 127.0.0.1 by default and has no authentication. Do not expose it to the internet as is.
- Requests to the model provider never carry Sentry trace headers (`tracePropagationTargets: []`).

MIT licensed.
