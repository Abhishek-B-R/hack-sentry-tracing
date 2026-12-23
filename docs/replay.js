"use strict";

/* Static replay of one benchmark run. Reads results.json written by `npm run bench -- --publish`. */

const LEDGER_PARTS = [
  ["system", "system prompt"],
  ["toolDefinitions", "tool definitions"],
  ["user", "user messages"],
  ["assistant", "assistant messages"],
  ["toolResultsCurrent", "tool results, this turn"],
  ["toolResultsStale", "tool results, earlier turns"],
];
const AGENTS = { before: "shaadi-desk-v1 (before)", after: "shaadi-desk-v2 (after)" };

const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const formatMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms.toFixed(ms < 10 ? 1 : 0)} ms`);
const formatInt = (value) => Number(value).toLocaleString("en-US");
const formatCost = (value) => `$${value.toFixed(5)}`;
const sum = (rows, pick) => rows.reduce((total, row) => total + pick(row), 0);

function ledgerBar(tokens) {
  const bar = el("div", "ledger");
  const total = LEDGER_PARTS.reduce((acc, [key]) => acc + (tokens[key] || 0), 0);
  if (total === 0) return bar;
  const labels = [];
  for (const [key, label] of LEDGER_PARTS) {
    const value = tokens[key] || 0;
    if (value === 0) continue;
    const segment = el("span", `seg-${key}`);
    segment.style.width = `${(value / total) * 100}%`;
    bar.append(segment);
    labels.push(`${label}: ${formatInt(value)} tokens`);
  }
  bar.title = labels.join("\n");
  return bar;
}

function renderStep(step) {
  const failed = step.kind === "tool" ? !step.ok : Boolean(step.error);
  const row = el("li", `step ${step.kind}${failed ? " error" : ""}`);
  row.append(el("span", "kind", step.kind));
  const body = el("div", "body");
  if (step.kind === "model") {
    const text = step.error
      ? `failed: ${step.error}`
      : `${formatInt(step.inputTokens)} tokens in, ${formatInt(step.outputTokens)} out` +
        (step.toolCallsRequested > 0 ? `, asked for ${step.toolCallsRequested} tool call${step.toolCallsRequested > 1 ? "s" : ""}` : ", final answer");
    body.append(el("div", "", text), ledgerBar(step.contextTokens));
  } else {
    body.append(el("div", "", `${step.name}${failed ? ` failed (${step.errorCode})` : ""}, ${formatInt(step.resultChars)} chars back`));
    body.append(el("code", "", step.arguments), el("code", "", step.resultPreview));
  }
  row.append(body, el("span", "dur", formatMs(step.durationMs)));
  return row;
}

function renderRun(row) {
  const box = el("div", `run${row.correct ? "" : " wrong"}`);
  const title = el("h3", "", AGENTS[row.mode]);
  title.append(el("span", `verdict ${row.correct ? "ok" : "no"}`, row.correct ? "correct" : "wrong"));
  box.append(title, el("p", "answer", row.answer));
  if (!row.correct) box.append(el("p", "check", `Checker: ${row.checkDetail}`));

  const chips = el("div", "chips");
  const items = [
    [formatMs(row.durationMs)],
    [`${row.modelCalls} model calls`],
    [`${row.toolCalls} tool calls`],
    [`${row.toolErrors} tool errors`, row.toolErrors > 0],
    [`${formatInt(row.inputTokens)} tokens in`],
    [`${formatInt(row.outputTokens)} tokens out`],
  ];
  if (typeof row.costUsd === "number") items.push([formatCost(row.costUsd)]);
  if (row.stopReason !== "final_answer") items.push([`stopped: ${row.stopReason}`, true]);
  for (const [text, bad] of items) chips.append(el("span", `chip${bad ? " bad" : ""}`, text));
  box.append(chips);

  const steps = el("ol", "steps");
  for (const step of row.steps) steps.append(renderStep(step));
  box.append(steps);
  box.append(el("p", "ids", `conversation ${row.conversationId}${row.traceId ? ` · trace ${row.traceId}` : ""}`));
  return box;
}

function renderTask(rows, taskId, repeat = 1) {
  const detail = $("detail");
  detail.replaceChildren();
  const ofTask = rows.filter((row) => row.taskId === taskId);
  const repeats = [...new Set(ofTask.map((row) => row.repeat))].sort((a, b) => a - b);
  if (repeats.length > 1) {
    const picker = el("div", "tabs");
    for (const number of repeats) {
      const wrong = ofTask.some((row) => row.repeat === number && !row.correct);
      const button = el("button", "", `run ${number}${wrong ? " ✗" : ""}`);
      button.type = "button";
      button.setAttribute("aria-selected", String(number === repeat));
      button.addEventListener("click", () => renderTask(rows, taskId, number));
      picker.append(button);
    }
    detail.append(picker);
  }
  const own = ofTask.filter((row) => row.repeat === repeat);
  const turns = [...new Set(own.map((row) => row.turn))].sort((a, b) => a - b);
  for (const turn of turns) {
    const block = el("div", "turn-block");
    const forTurn = own.filter((row) => row.turn === turn);
    block.append(el("p", "question", `${turns.length > 1 ? `Turn ${turn}: ` : ""}${forTurn[0].prompt}`));
    const columns = el("div", "columns");
    for (const mode of ["before", "after"]) {
      const row = forTurn.find((candidate) => candidate.mode === mode);
      if (row) columns.append(renderRun(row));
    }
    block.append(columns);
    detail.append(block);
  }
  for (const button of document.querySelectorAll("#tasks button")) button.setAttribute("aria-selected", String(button.dataset.task === taskId));
}

function renderTotals(rows) {
  const before = rows.filter((row) => row.mode === "before");
  const after = rows.filter((row) => row.mode === "after");
  const priced = rows.length > 0 && rows.every((row) => typeof row.costUsd === "number");
  const metrics = [
    ["Correct turns", (set) => set.filter((row) => row.correct).length, (value, set) => `${value}/${set.length}`, true],
    ["Model calls", (set) => sum(set, (row) => row.modelCalls), String],
    ["Tool calls", (set) => sum(set, (row) => row.toolCalls), String],
    ["Tool errors", (set) => sum(set, (row) => row.toolErrors), String],
    ["Latency", (set) => sum(set, (row) => row.durationMs), formatMs],
    ["Time inside tools", (set) => sum(set, (row) => row.toolDurationMs), formatMs],
    ["Input tokens", (set) => sum(set, (row) => row.inputTokens), formatInt],
    ["Output tokens", (set) => sum(set, (row) => row.outputTokens), formatInt],
  ];
  if (priced) metrics.push(["Cost", (set) => sum(set, (row) => row.costUsd), formatCost]);

  const table = el("table");
  const head = el("tr");
  for (const title of ["", AGENTS.before, AGENTS.after, "Change"]) head.append(el("th", "", title));
  table.append(head);
  for (const [label, pick, format, higherIsBetter] of metrics) {
    const a = pick(before);
    const b = pick(after);
    const line = el("tr");
    line.append(el("td", "", label), el("td", "", format(a, before)), el("td", "", format(b, after)));
    let change = "";
    let tone = "";
    if (a !== 0 && before.length > 0 && after.length > 0) {
      const percent = ((b - a) / a) * 100;
      change = `${percent > 0 ? "+" : ""}${percent.toFixed(1)}%`;
      if (percent !== 0) tone = percent > 0 === Boolean(higherIsBetter) ? "better" : "worse";
    }
    line.append(el("td", tone, change));
    table.append(line);
  }
  $("totals").replaceChildren(table);
}

async function init() {
  // results.json is a real run. results.mock.json only exists locally, after a mock run, for previewing the page.
  let data;
  for (const file of ["results.json", "results.mock.json"]) {
    try {
      const response = await fetch(file, { cache: "no-store" });
      if (!response.ok) continue;
      data = await response.json();
      break;
    } catch {
      // Try the next file.
    }
  }
  if (!data || !Array.isArray(data.rows) || !data.meta) {
    const banner = $("banner");
    banner.hidden = false;
    banner.textContent = 'No run data yet. Run "npm run bench -- --publish" to write docs/results.json.';
    return;
  }

  const { meta, rows } = data;
  $("meta").textContent =
    `Model ${meta.model} via ${meta.provider} · ${meta.guestCount} guests, seed ${meta.seed} · run at ${meta.startedAt}` +
    (meta.prices ? ` · priced at $${meta.prices.inputPerMTok} in / $${meta.prices.outputPerMTok} out per million tokens` : "");
  const failed = rows.filter((row) => row.stopReason === "model_error").length;
  const estimated = rows.filter((row) => row.usageEstimated).length;
  if (!meta.isMockModel && (failed > 0 || estimated > 0)) {
    const notes = [];
    if (failed > 0) notes.push(`${failed} of ${rows.length} turns ended because a model request failed, so the totals are incomplete.`);
    if (estimated > 0) notes.push(`Token counts for ${estimated} of ${rows.length} turns are estimates.`);
    $("banner").hidden = false;
    $("banner").textContent = notes.join(" ");
  }
  if (meta.isMockModel) {
    const banner = $("banner");
    banner.hidden = false;
    banner.textContent = "This run used the scripted mock model. Token counts are estimates and latency is not model latency. These are not measurements.";
  }

  renderTotals(rows);

  const legend = $("legend");
  for (const [key, label] of LEDGER_PARTS) {
    const entry = el("span");
    entry.append(el("i", `seg-${key}`), document.createTextNode(label));
    legend.append(entry);
  }

  const taskIds = [...new Set(rows.map((row) => row.taskId))];
  const tabs = $("tasks");
  for (const taskId of taskIds) {
    const wrong = rows.some((row) => row.taskId === taskId && !row.correct);
    const button = el("button", "", `${taskId}${wrong ? " ✗" : ""}`);
    button.type = "button";
    button.dataset.task = taskId;
    button.setAttribute("role", "tab");
    button.addEventListener("click", () => {
      renderTask(rows, taskId);
      history.replaceState(null, "", `#${taskId}`);
    });
    tabs.append(button);
  }
  // Task ids are plain ASCII, so the hash needs no decoding (and a malformed one must not break the page).
  const fromHash = location.hash.slice(1);
  if (taskIds.length > 0) renderTask(rows, taskIds.includes(fromHash) ? fromHash : taskIds[0]);
}

void init();
