# Bug hunt, 24 Dec 2026 (IST)

Five rounds, each on a different surface. Every defect found was fixed with a regression test that fails before the fix.

## Round 1: rupee parsing (`src/money.ts`)

Probed `parseAmountINR` with 18 spellings: units, Rs/INR prefixes, `/-` and "only" suffixes, ranges, mixed units, negatives, junk.

- **Defect:** `"1,2,3"` was read as 123. The parser dropped every comma without checking it was a real digit grouping, so a garbled amount turned into a plausible number. That is the same class of silent error the post is about.
  **Fix:** commas must form Indian (12,34,567) or international (1,234,567) grouping, or the amount is refused. Tests: `refuses commas in places no grouping puts them`, `accepts international grouping as well as Indian grouping`.
- **Defect:** an amount too large for an exact integer was accepted. **Fix:** refused. Test: `refuses amounts too large to hold exactly`.
- Checked and fine: ranges and mixed units are refused; "per plate", "only", "/-" accepted; ledger data parses to the same values.

## Round 2: arithmetic and formatting (`src/tools/calculate.ts`, `formatINR`)

Probed division by zero, `**`, `^`, `%`, exponents, empty input, 300+ characters, 5,000 nested parentheses, trailing operators, double negation.

- All refused with a clear message or evaluated correctly. The length cap stops deep nesting before recursion.
- **Defect:** `formatINR(1e21)` printed `₹1e,+21`. **Fix:** numbers beyond exact integer range are grouped by `Intl` with the `en-IN` locale. Test: `groups numbers too large for exact integer digits`. Not reachable from the current dataset; fixed because the function is shared.

## Round 3: the HTTP server (`src/server.ts`)

Wrong method, wrong content type, array body, malformed session id, `..` paths with and without normalisation, HEAD, 20 KB body, unbounded body.

- All answered with the right status (405, 415, 400, 400, 404, 200, 413, 413) and no stack traces. Only allowlisted files are served. No defects.

## Round 4: the pages (`web/`, `docs/`, static build)

- No `innerHTML` or similar anywhere in the UI code; all text goes through DOM nodes. CSP on the server and in `_headers` is `default-src 'none'` with `'self'` scripts.
- Every image the DEV post embeds is in `dist-static/shots/` and returns 200 on the live site. Both links in the post render as `/replay` and `/`, not with a trailing period.
- **Defect (presentation):** the replay totals showed "+2300.0%" for correct turns, a percentage of a base of one. **Fix:** shown as "+23 turns".
- **Defect (style rule):** the warning banner had a 5 px left accent border. **Fix:** removed.
- Both pages loaded in Chromium with no console errors, before and after.

## Round 5: tracing (`src/tracing.ts`) and a fresh clone

Fuzzed `messagesAttribute` with 400 random histories (1 to 60 messages, texts up to 60,000 characters, heavy JSON escaping) at caps of 500, 2,000 and 20,000.

- **Defect:** at a cap of 500, 109 of the 400 results were over the cap, by up to 97 characters. The last-resort branch kept the first user message at 500 characters before escaping, which alone could exceed a small cap. The production cap is 20,000, where it never happened, so no sent trace was affected.
  **Fix:** the first message is shrunk step by step until it fits. After the fix, 0 of 400 over the cap. Test: `stays under a small cap even when the first user message is long`.
- `scaleLedgerToTokens` parts always add up to the input token count (checked with uneven splits).
- Fresh clone of `main` after the fixes: see the end of this file.

## Fresh clone after the fixes

Run on 24 Dec 2026, 23:22 IST, from a new clone of `origin/main` at commit 8d2cc73:

- `npm start`: serves on 127.0.0.1:4317, `/api/chat` answers.
- `npm test`: 139 pass, 0 fail. `npm run typecheck`: clean.
- `npm run demo`: both tables print.
- `npm run build:static`: `dist-static/` written, 12 post images present.
