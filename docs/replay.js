/* Static replay of one benchmark run. Reads results.json written by `npm run bench -- --publish`. */
import { AGENTS, el, formatCost, formatInt, formatMs, legend, renderTurn, segmented } from "./trace.js";

const $ = (id) => document.getElementById(id);
const sum = (rows, pick) => rows.reduce((total, row) => total + pick(row), 0);
const state = { task: "", repeat: 1, scale: "tokens", rows: [] };

const toRun = (row) => ({
  ...row,
  check: { correct: row.correct, detail: row.checkDetail },
  ids: `conversation ${row.conversationId}${row.traceId ? ` · trace ${row.traceId}` : ""}`,
});

function render() {
  const own = state.rows.filter((row) => row.taskId === state.task && row.repeat === state.repeat);
  const turns = [...new Set(own.map((row) => row.turn))].sort((a, b) => a - b);
  $("detail").replaceChildren(
    ...turns.map((turn) => {
      const forTurn = own.filter((row) => row.turn === turn).sort((a) => (a.mode === "before" ? -1 : 1));
      return renderTurn(`${turns.length > 1 ? `Turn ${turn}: ` : ""}${forTurn[0].prompt}`, forTurn.map(toRun), state.scale);
    }),
  );
  for (const button of $("tasks").children) {
    button.setAttribute("aria-pressed", String(button.dataset.task === state.task));
    const wrong = state.rows.some((row) => row.taskId === button.dataset.task && row.repeat === state.repeat && !row.correct);
    button.textContent = `${button.dataset.task}${wrong ? " ✗" : ""}`;
    button.setAttribute("aria-label", `${button.dataset.task}${wrong ? ", has a wrong answer" : ""}`);
  }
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
  for (const title of ["Measure", "v1", "v2", "Change"]) {
    const cell = el("th", "", title);
    cell.scope = "col";
    head.append(cell);
  }
  head.children[1].title = AGENTS.before;
  head.children[2].title = AGENTS.after;
  const thead = el("thead");
  thead.append(head);
  const body = el("tbody");
  for (const [label, pick, format, higherIsBetter] of metrics) {
    const a = pick(before);
    const b = pick(after);
    const line = el("tr");
    const name = el("th", "", label);
    name.scope = "row";
    line.append(name, el("td", "", format(a, before)), el("td", "", format(b, after)));
    let change = "";
    let tone = "";
    if (label === "Correct turns" && before.length > 0 && after.length > 0) {
      // A count of right answers: the difference in turns says more than a percentage of a small base.
      const delta = b - a;
      change = delta === 0 ? "" : `${delta > 0 ? "+" : ""}${delta} ${Math.abs(delta) === 1 ? "turn" : "turns"}`;
      if (delta !== 0) tone = delta > 0 ? "better" : "worse";
    } else if (a !== 0 && before.length > 0 && after.length > 0) {
      const percent = ((b - a) / a) * 100;
      change = `${percent > 0 ? "+" : ""}${percent.toFixed(1)}%`;
      if (percent !== 0) tone = percent > 0 === Boolean(higherIsBetter) ? "better" : "worse";
    }
    line.append(el("td", tone, change));
    body.append(line);
  }
  table.append(thead, body);
  $("totals").replaceChildren(table);
}

function showBanner(text) {
  $("banner").hidden = false;
  $("banner").textContent = text;
}

async function init() {
  // On the demo server and in the static build this page sits beside the demo; on GitHub Pages it is alone.
  $("nav").hidden = !/\/replay(\.html)?$/.test(location.pathname);
  // results.json is a real run. results.mock.json only exists after a mock run or in the static build.
  let data;
  for (const file of ["results.json", "results.mock.json"]) {
    try {
      const response = await fetch(file, { cache: "no-store" });
      if (!response.ok) continue;
      data = await response.json();
      if (data) break;
    } catch {
      // Try the next file.
    }
  }
  if (!data || !Array.isArray(data.rows) || !data.meta) {
    showBanner('No run data yet. Run "npm run bench -- --publish" for a real run, or "npm run demo -- --publish" for a mock preview.');
    for (const section of document.querySelectorAll("main section")) section.hidden = true;
    return;
  }

  const { meta, rows } = data;
  state.rows = rows;
  $("meta").textContent =
    `Model ${meta.model} via ${meta.provider} · ${meta.guestCount} guests, seed ${meta.seed} · run at ${meta.startedAt}` +
    (meta.repeat > 1 ? ` · totals add up all ${meta.repeat} repeats` : "") +
    (meta.prices ? ` · priced at $${meta.prices.inputPerMTok} in / $${meta.prices.outputPerMTok} out per million tokens` : "");
  const failed = rows.filter((row) => row.stopReason === "model_error").length;
  const estimated = rows.filter((row) => row.usageEstimated).length;
  if (!meta.isMockModel && (failed > 0 || estimated > 0)) {
    const notes = [];
    if (failed > 0) notes.push(`${failed} of ${rows.length} turns ended because a model request failed, so the totals are incomplete.`);
    if (estimated > 0) notes.push(`Token counts for ${estimated} of ${rows.length} turns are estimates.`);
    showBanner(notes.join(" "));
  }
  if (meta.isMockModel) showBanner("Mock model run: a script, not a language model. Token counts are estimates and latency is not model latency. These are not results.");

  renderTotals(rows);
  legend($("legend"));

  const taskIds = [...new Set(rows.map((row) => row.taskId))];
  for (const taskId of taskIds) {
    const button = el("button");
    button.type = "button";
    button.dataset.task = taskId;
    button.addEventListener("click", () => {
      state.task = taskId;
      render();
      history.replaceState(null, "", `#${taskId}`);
    });
    $("tasks").append(button);
  }

  const repeats = [...new Set(rows.map((row) => row.repeat))].sort((a, b) => a - b);
  if (repeats.length > 1) {
    $("repeat-control").hidden = false;
    for (const repeat of repeats) {
      const button = el("button", "", `run ${repeat}`);
      button.type = "button";
      button.dataset.value = String(repeat);
      $("repeat").append(button);
    }
    segmented($("repeat"), String(state.repeat), (value) => {
      state.repeat = Number(value);
      render();
    });
  }
  segmented($("scale"), state.scale, (value) => {
    state.scale = value;
    render();
  });

  // Compared as text, so an odd hash cannot throw.
  state.task = taskIds.find((taskId) => `#${taskId}` === location.hash) ?? taskIds[0];
  render();
}

void init();
