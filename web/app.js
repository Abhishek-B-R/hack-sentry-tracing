import { chat, loadInfo } from "./api.js";
import { AGENTS, el, legend, redraw, renderTurn, segmented } from "./trace.js";

const $ = (id) => document.getElementById(id);
const state = { view: "both", scale: "tokens", busy: false, sessions: {}, turns: [] };

const modes = () => (state.view === "both" ? ["before", "after"] : [state.view]);

function render() {
  if (state.turns.length === 0) {
    $("turns").replaceChildren(
      el("p", "empty", "Pick a sample question or type your own. Each model call and tool call shows up as a span. Open a span to see its tokens, arguments and what the model was really told. For a multi-turn story, ask the three hotel room questions in order."),
    );
    return;
  }
  const sections = state.turns.map((turn, index) => renderTurn(`Turn ${index + 1}: ${turn.question}`, turn.runs, state.scale));
  redraw($("turns"), sections.reverse());
}

function setBusy(busy) {
  state.busy = busy;
  for (const node of document.querySelectorAll("#send, #input, #samples button, #view button, #new-chat")) node.disabled = busy;
}

function resetConversation() {
  state.sessions = {};
  state.turns = [];
  $("announce").textContent = "New conversation";
  render();
}

function toRun(mode, data) {
  return {
    mode,
    answer: data.answer,
    check: data.check,
    stopReason: data.stopReason,
    steps: data.steps,
    ...data.totals,
    ids: `conversation ${data.sessionId}${data.traceId ? ` · trace ${data.traceId}` : ""}`,
  };
}

async function ask(question) {
  question = question.trim();
  if (state.busy || !question) return false;
  const opener = document.activeElement;
  setBusy(true);
  const turn = { question, runs: modes().map((mode) => ({ mode, pending: true })) };
  state.turns.push(turn);
  render();
  $("announce").textContent = "Working";
  await Promise.all(
    turn.runs.map(async ({ mode }, index) => {
      try {
        const data = await chat({ mode, message: question, sessionId: state.sessions[mode] });
        const expired = state.sessions[mode] && data.sessionId !== state.sessions[mode];
        state.sessions[mode] = data.sessionId;
        turn.runs[index] = toRun(mode, data);
        if (expired) turn.runs[index].notice = "The earlier conversation expired on the server, so this answer starts a new one.";
      } catch (error) {
        turn.runs[index] = { mode, error: error instanceof Error ? error.message : String(error) };
      }
      render();
    }),
  );
  setBusy(false);
  $("announce").textContent = turn.runs
    .map((run) => `${AGENTS[run.mode]}: ${run.error ? `failed, ${run.error}` : run.answer}`)
    .join(" ");
  // Disabling the controls dropped keyboard focus; put it back where the question came from.
  (opener instanceof HTMLElement && opener !== document.body ? opener : $("input")).focus({ preventScroll: true });
  return turn.runs.every((run) => !run.error);
}

async function init() {
  segmented($("view"), state.view, (value) => {
    // Pressing the choice already in use must not wipe the conversation.
    if (value === state.view) return;
    state.view = value;
    // The two versions must have seen the same history, so changing what runs starts over.
    resetConversation();
  });
  segmented($("scale"), state.scale, (value) => {
    state.scale = value;
    render();
  });
  $("new-chat").addEventListener("click", resetConversation);
  $("composer").addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = $("input");
    const question = input.value;
    input.value = "";
    // Give the question back if it did not get through.
    if (!(await ask(question)) && !input.value) input.value = question;
  });
  legend($("legend"));
  render();

  try {
    const info = await loadInfo();
    const notes = [];
    if (info.isMockModel) notes.push("Mock model in use: a script, not a language model. It only answers the sample questions, and its token counts and timings are estimates, not measurements. It keeps retrying a failed tool until it works, so v1 often ends up right here. The real model often did not retry: see Run replay.");
    else notes.push(`Model: ${info.model} via ${info.provider}.`);
    notes.push(`${info.guestCount} synthetic guests.`);
    if (info.inBrowser) notes.push("This copy runs entirely in your browser and sends no traces.");
    else notes.push(info.sentryEnabled ? "Traces are being sent to Sentry." : "SENTRY_DSN is not set, so no traces are sent.");
    $("status").textContent = notes.join(" ");

    for (const sample of info.samples) {
      sample.prompts.forEach((prompt, index) => {
        const label = sample.prompts.length > 1 ? `${sample.title.replace(/ \(.*\)$/, "")} ${index + 1}/${sample.prompts.length}` : sample.title;
        const button = el("button", "", label);
        button.type = "button";
        button.title = prompt;
        button.addEventListener("click", () => void ask(prompt));
        $("samples").append(button);
      });
    }
  } catch (error) {
    $("status").textContent = `Could not load the demo: ${error instanceof Error ? error.message : String(error)}`;
  }
}

void init();
