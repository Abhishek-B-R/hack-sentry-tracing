"use strict";

const LEDGER_PARTS = [
  ["system", "system prompt"],
  ["toolDefinitions", "tool definitions"],
  ["user", "user messages"],
  ["assistant", "assistant messages"],
  ["toolResultsCurrent", "tool results, this turn"],
  ["toolResultsStale", "tool results, earlier turns"],
];

const state = { mode: "after", sessionId: undefined, busy: false };

const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const formatMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms.toFixed(ms < 10 ? 1 : 0)} ms`);
const formatInt = (value) => Number(value).toLocaleString("en-US");

function setBusy(busy) {
  state.busy = busy;
  $("send").disabled = busy;
  $("input").disabled = busy;
  for (const button of document.querySelectorAll(".samples button, .switch button, #new-chat")) button.disabled = busy;
}

function resetConversation() {
  state.sessionId = undefined;
  $("messages").replaceChildren();
  $("turns").replaceChildren(el("p", "empty", "Ask something. Every model call and tool call of the turn shows up here, the same steps that are sent to Sentry as spans."));
  $("ids").replaceChildren();
}

function setMode(mode) {
  if (mode === state.mode) return;
  state.mode = mode;
  $("mode-before").setAttribute("aria-pressed", String(mode === "before"));
  $("mode-after").setAttribute("aria-pressed", String(mode === "after"));
  resetConversation();
}

function addMessage(role, text, extraClass) {
  const item = el("li", `${role}${extraClass ? ` ${extraClass}` : ""}`, text);
  $("messages").append(item);
  item.scrollIntoView({ block: "end" });
  return item;
}

function ledgerBar(tokens) {
  const total = LEDGER_PARTS.reduce((sum, [key]) => sum + (tokens[key] || 0), 0);
  const bar = el("div", "ledger");
  if (total === 0) return bar;
  const labels = [];
  for (const [key, label] of LEDGER_PARTS) {
    const value = tokens[key] || 0;
    if (value === 0) continue;
    const segment = el("span", `seg-${key}`);
    segment.style.width = `${(value / total) * 100}%`;
    bar.append(segment);
    labels.push(`${label}: ${formatInt(value)}`);
  }
  bar.title = labels.join("\n");
  return bar;
}

function renderStep(step) {
  const failed = step.kind === "tool" ? !step.ok : Boolean(step.error);
  const row = el("li", `step ${step.kind}${failed ? " error" : ""}`);
  row.append(el("span", "kind", step.kind === "model" ? "model" : "tool"));
  const detail = el("div", "detail");
  if (step.kind === "model") {
    const summary = step.error
      ? `failed: ${step.error}`
      : `${formatInt(step.inputTokens)} tokens in, ${formatInt(step.outputTokens)} out` +
        (step.toolCallsRequested > 0 ? `, asked for ${step.toolCallsRequested} tool call${step.toolCallsRequested > 1 ? "s" : ""}` : ", final answer") +
        (step.retries > 0 ? `, ${step.retries} HTTP retr${step.retries > 1 ? "ies" : "y"}` : "");
    detail.append(el("div", "", summary), ledgerBar(step.contextTokens));
  } else {
    detail.append(el("div", "", `${step.name}${failed ? ` failed (${step.errorCode})` : ""}, ${formatInt(step.resultChars)} chars back`));
    detail.append(el("code", "", step.arguments));
  }
  row.append(detail, el("span", "dur", formatMs(step.durationMs)));
  return row;
}

function renderTurn(question, data) {
  const turns = $("turns");
  if (turns.querySelector(".empty")) turns.replaceChildren();

  const block = el("section", "turn");
  block.append(el("h3", "", `Turn ${data.turn}: ${question}`));

  const totals = el("div", "totals");
  const chips = [
    [`${formatMs(data.totals.durationMs)} total`],
    [`${data.totals.modelCalls} model calls`],
    [`${data.totals.toolCalls} tool calls`],
    [`${data.totals.toolErrors} tool errors`, data.totals.toolErrors > 0],
    [`${formatInt(data.totals.inputTokens)} tokens in`],
    [`${formatInt(data.totals.outputTokens)} tokens out`],
  ];
  if (data.totals.costUsd !== null) chips.push([`$${data.totals.costUsd.toFixed(5)}`]);
  if (data.totals.usageEstimated) chips.push(["token counts estimated"]);
  if (data.stopReason !== "final_answer") chips.push([`stopped: ${data.stopReason}`, true]);
  for (const [text, bad] of chips) totals.append(el("span", `chip${bad ? " bad" : ""}`, text));
  block.append(totals);

  const steps = el("ol", "steps");
  for (const step of data.steps) steps.append(renderStep(step));
  block.append(steps);

  const legend = el("div", "legend");
  for (const [key, label] of LEDGER_PARTS) {
    const entry = el("span");
    entry.append(el("i", `seg-${key}`), document.createTextNode(label));
    legend.append(entry);
  }
  block.append(legend);
  turns.prepend(block);

  const ids = $("ids");
  ids.replaceChildren(document.createTextNode(`${data.agent} · conversation `), el("code", "", data.sessionId));
  if (data.traceId) ids.append(document.createTextNode(" · last trace "), el("code", "", data.traceId));
}

async function ask(question) {
  if (state.busy || !question.trim()) return;
  setBusy(true);
  addMessage("user", question);
  const pending = addMessage("assistant", "Working...", "pending");
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: state.mode, message: question, sessionId: state.sessionId }),
    });
    const data = await response.json().catch(() => ({ error: "The server sent an unreadable response" }));
    if (!response.ok) throw new Error(data.error || `Request failed with status ${response.status}`);
    if (state.sessionId && data.sessionId !== state.sessionId) {
      pending.before(el("li", "assistant pending", "The earlier conversation expired on the server, so this answer starts a new one."));
    }
    state.sessionId = data.sessionId;
    pending.className = `assistant${data.stopReason === "final_answer" ? "" : " failed"}`;
    pending.textContent = data.answer;
    renderTurn(question, data);
  } catch (error) {
    pending.className = "assistant failed";
    pending.textContent = `Something went wrong: ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    setBusy(false);
    $("input").focus();
  }
}

async function init() {
  $("mode-before").addEventListener("click", () => setMode("before"));
  $("mode-after").addEventListener("click", () => setMode("after"));
  $("new-chat").addEventListener("click", resetConversation);
  $("composer").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = $("input");
    const question = input.value;
    input.value = "";
    void ask(question);
  });

  try {
    const response = await fetch("/api/info");
    if (!response.ok) throw new Error(`status ${response.status}`);
    const info = await response.json();
    const notes = [`Model: ${info.model} via ${info.provider}.`, `${info.guestCount} guests on the list.`];
    if (info.isMockModel) notes.push("This is the scripted mock model: it only answers the sample questions, and its token counts are estimates.");
    notes.push(info.sentryEnabled ? "Traces are being sent to Sentry." : "SENTRY_DSN is not set, so no traces are sent.");
    $("status").textContent = notes.join(" ");

    const samples = $("samples");
    for (const sample of info.samples) {
      sample.prompts.forEach((prompt, index) => {
        const label = sample.prompts.length > 1 ? `${sample.title.replace(/ \(.*\)$/, "")} ${index + 1}/${sample.prompts.length}` : sample.title;
        const button = el("button", "", label);
        button.type = "button";
        button.title = prompt;
        button.addEventListener("click", () => void ask(prompt));
        samples.append(button);
      });
    }
  } catch (error) {
    $("status").textContent = `Could not load demo info: ${error instanceof Error ? error.message : String(error)}`;
  }
}

void init();
