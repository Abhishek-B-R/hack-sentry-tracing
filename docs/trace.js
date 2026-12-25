/* The trace view shared by the demo and the replay page: one turn as a waterfall of spans, v1 beside v2. */

export const PARTS = [
  ["system", "system prompt"],
  ["toolDefinitions", "tool definitions"],
  ["user", "user messages"],
  ["assistant", "assistant messages"],
  ["toolResultsCurrent", "tool results, this turn"],
  ["toolResultsStale", "tool results, earlier turns (re-sent)"],
];
export const AGENTS = { before: "shaadi-desk-v1", after: "shaadi-desk-v2" };

export const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
export const formatMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms.toFixed(ms < 10 ? 1 : 0)} ms`);
export const formatInt = (value) => Number(value).toLocaleString("en-US");
export const formatCost = (value) => `$${value.toFixed(5)}`;

const failedStep = (step) => (step.kind === "tool" ? !step.ok : Boolean(step.error));

/** The length of a span's bar on the chosen scale. A tool's "tokens" are what its result adds to the context (about 4 characters each). */
export function spanSize(step, scale) {
  if (scale === "time") return step.durationMs;
  return step.kind === "model" ? step.inputTokens + step.outputTokens : Math.ceil(step.resultChars / 4);
}

export const traceSize = (run, scale) => run.steps.reduce((total, step) => total + spanSize(step, scale), 0);

/**
 * The label on a turn's root span. On the token scale this is the turn's real token count, not the
 * sum of the bars: a tool's bar is an estimate of text that is counted again in the next model call's input.
 */
export function rootLabel(run, scale) {
  return scale === "time" ? formatMs(run.durationMs) : `${formatInt(run.inputTokens + run.outputTokens)} tok`;
}

const TOOL_TOKENS_HINT = "Estimated from the result's length (about 4 characters a token). These tokens are counted again in the next model call's input.";

/** Short sentences on how the two versions differed on one question. */
export function compare(before, after) {
  if (!before || !after || before.error || after.error) return [];
  const notes = [];
  if (before.check && after.check && before.check.correct !== after.check.correct) {
    notes.push(`${before.check.correct ? "v2" : "v1"} answered wrong`);
  }
  if (before.inputTokens > 0 && after.inputTokens !== before.inputTokens) {
    const percent = Math.round((Math.abs(after.inputTokens - before.inputTokens) / before.inputTokens) * 100);
    notes.push(`v2 sent ${percent}% ${after.inputTokens < before.inputTokens ? "fewer" : "more"} input tokens`);
  }
  const hidden = before.steps.filter((step) => step.kind === "tool" && !step.ok && step.errorMessage && !step.resultPreview.includes(step.errorMessage)).length;
  if (hidden > 0) notes.push(`v1 hid the real reason for ${hidden} failed tool call${hidden > 1 ? "s" : ""} from the model`);
  return notes;
}

function bar(step, scale, offset, total) {
  const track = el("span", "track");
  const fill = el("span", `bar ${step.kind === "model" ? "chat" : step.kind}`);
  fill.style.left = `${(offset / total) * 100}%`;
  fill.style.width = `${(spanSize(step, scale) / total) * 100}%`;
  // On the token scale a model call's bar is split by where its input tokens came from.
  if (scale === "tokens" && step.kind === "model" && !step.error) {
    const sum = PARTS.reduce((acc, [key]) => acc + (step.contextTokens[key] || 0), 0);
    for (const [key] of PARTS) {
      if (!step.contextTokens[key]) continue;
      const part = el("span", `seg-${key}`);
      part.style.width = `${(step.contextTokens[key] / sum) * 100}%`;
      fill.append(part);
    }
  }
  track.append(fill);
  return track;
}

function valueText(step, scale) {
  if (scale === "time") return formatMs(step.durationMs);
  return step.kind === "model" ? `${formatInt(spanSize(step, scale))} tok` : `+${formatInt(spanSize(step, scale))} tok`;
}

function block(title, text) {
  return [el("h4", "", title), el("pre", "", text)];
}

function details(step) {
  const more = el("div", "more");
  if (step.kind === "model") {
    if (step.error) {
      more.append(...block("Error", step.error));
      return more;
    }
    const facts = [
      `${formatInt(step.inputTokens)} tokens in, ${formatInt(step.outputTokens)} tokens out`,
      step.toolCallsRequested > 0 ? `asked for ${step.toolCallsRequested} tool call${step.toolCallsRequested > 1 ? "s" : ""}` : "gave the final answer",
      typeof step.costUsd === "number" ? formatCost(step.costUsd) : "cost not priced",
      formatMs(step.durationMs),
    ];
    if (step.retries > 0) facts.push(`${step.retries} HTTP retries`);
    more.append(el("div", "", facts.join(" · ")), el("h4", "", "Where the input tokens came from"));
    const list = el("ul");
    for (const [key, label] of PARTS) {
      if (!step.contextTokens[key]) continue;
      const item = el("li");
      item.append(el("i", `seg-${key}`), document.createTextNode(`${label}: ${formatInt(step.contextTokens[key])}`));
      list.append(item);
    }
    more.append(list);
    return more;
  }
  more.append(el("div", "", `${formatInt(step.resultChars)} characters returned · ${formatMs(step.durationMs)}`));
  more.append(...block("Arguments", step.arguments));
  if (!step.ok) more.append(...block(`What really happened (${step.errorCode})`, step.errorMessage || step.errorCode));
  more.append(...block("What the model was shown", step.resultPreview));
  return more;
}

function waterfall(run, scale, total) {
  const list = el("ol", "spans");
  list.setAttribute("aria-label", `Spans for ${AGENTS[run.mode]}, bar length by ${scale}`);

  const root = el("li", `root${run.stopReason === "final_answer" ? "" : " failed"}`);
  const rootRow = el("div", "row");
  const whole = traceSize(run, scale);
  const track = el("span", "track");
  const fill = el("span", "bar");
  fill.style.width = `${(whole / total) * 100}%`;
  track.append(fill);
  rootRow.append(el("span", "name", `invoke_agent ${AGENTS[run.mode]}`), track, el("span", "value", rootLabel(run, scale)));
  root.append(rootRow);
  list.append(root);

  let offset = 0;
  for (const step of run.steps) {
    const item = el("li", `child${failedStep(step) ? " failed" : ""}`);
    const box = el("details");
    const row = el("summary", "row");
    const name = step.kind === "model" ? "chat" : `execute_tool ${step.name}`;
    const value = el("span", "value", valueText(step, scale));
    if (scale === "tokens" && step.kind === "tool") value.title = TOOL_TOKENS_HINT;
    row.append(el("span", "name", `${name}${failedStep(step) ? " (error)" : ""}`), bar(step, scale, offset, total), value);
    box.append(row, details(step));
    item.append(box);
    if (step.kind === "tool" && !step.ok) {
      const note = el("p", "swallowed");
      note.append(el("b", "", "Real error: "), document.createTextNode(`${step.errorMessage || step.errorCode} `));
      note.append(el("b", "", "Model was told: "), document.createTextNode(step.resultPreview));
      item.append(note);
    }
    list.append(item);
    offset += spanSize(step, scale);
  }
  return list;
}

function stat(label, value, bad) {
  const box = el("div", bad ? "bad" : "");
  box.append(el("dt", "", label), el("dd", "", value));
  return box;
}

/**
 * One version's side of a turn. `run` is { mode, answer, check, stopReason, steps, inputTokens,
 * outputTokens, toolErrors, durationMs, costUsd, ids } or { mode, error } or { mode, pending }.
 */
function column(run, scale, total) {
  const verdict = run.pending
    ? ["", "running"]
    : run.error || run.stopReason !== "final_answer"
      ? ["broken", run.error ? "request failed" : `stopped: ${run.stopReason}`]
      : run.check
        ? run.check.correct ? ["right", "correct answer"] : ["wrong", "wrong answer"]
        : ["", "not graded"];
  const box = el("article", `run ${verdict[0]}`);
  const head = el("div", "run-head");
  head.append(el("h4", "", run.mode === "before" ? "v1, before the fixes" : "v2, after the fixes"), el("span", `badge ${verdict[0]}`, verdict[1]));
  box.append(head);
  if (run.pending) {
    box.append(el("p", "answer", "Working..."));
    return box;
  }
  if (run.error) {
    box.append(el("p", "answer", `Something went wrong: ${run.error}`));
    return box;
  }
  if (run.notice) box.append(el("p", "check", run.notice));
  box.append(el("p", "answer", run.answer));
  if (run.check && !run.check.correct) box.append(el("p", "check", `Checker: ${run.check.detail}`));
  const stats = el("dl", "stats");
  stats.append(
    stat("tokens in", formatInt(run.inputTokens)),
    stat("tokens out", formatInt(run.outputTokens)),
    stat("cost", typeof run.costUsd === "number" ? formatCost(run.costUsd) : "not priced"),
    stat("tool errors", String(run.toolErrors), run.toolErrors > 0),
    stat("time", formatMs(run.durationMs)),
  );
  box.append(stats, waterfall(run, scale, total));
  if (run.ids) box.append(el("p", "ids", run.ids));
  return box;
}

export function renderTurn(title, runs, scale) {
  const section = el("section", "turn");
  section.append(el("h3", "", title));
  const notes = compare(runs.find((run) => run.mode === "before" && !run.pending), runs.find((run) => run.mode === "after" && !run.pending));
  if (notes.length > 0) {
    const list = el("ul", "diff");
    for (const note of notes) list.append(el("li", "", note));
    section.append(list);
  }
  // Both sides share one scale, so a longer bar really is more.
  const total = Math.max(1e-9, ...runs.filter((run) => run.steps).map((run) => traceSize(run, scale)));
  const columns = el("div", "columns");
  for (const run of runs) columns.append(column(run, scale, total));
  section.append(columns);
  return section;
}

/** Redraws a list of nodes while keeping expanded spans open. */
export function redraw(container, nodes) {
  const open = new Set([...container.querySelectorAll("details")].flatMap((box, index) => (box.open ? [index] : [])));
  const fromEnd = container.querySelectorAll("details").length;
  container.replaceChildren(...nodes);
  const boxes = container.querySelectorAll("details");
  // New turns are added at the top, so count from the bottom.
  for (const index of open) {
    const box = boxes[boxes.length - fromEnd + index];
    if (box) box.open = true;
  }
}

export function legend(list) {
  for (const [key, label] of PARTS) {
    const item = el("li");
    item.append(el("i", `seg-${key}`), document.createTextNode(label));
    list.append(item);
  }
}

/** Wires a segmented control of buttons with data-value. Calls back with the chosen value. */
export function segmented(container, initial, onChange) {
  const buttons = [...container.querySelectorAll("button[data-value]")];
  const set = (value) => {
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.value === value));
  };
  set(initial);
  for (const button of buttons) {
    button.addEventListener("click", () => {
      set(button.dataset.value);
      onChange(button.dataset.value);
    });
  }
}
