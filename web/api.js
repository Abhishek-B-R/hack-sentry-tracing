/* How the page reaches the agent. The static build replaces this file with one that runs the agent in the browser. */

async function read(response) {
  const data = await response.json().catch(() => ({ error: "The server sent an unreadable response" }));
  if (!response.ok) throw new Error(data.error || `Request failed with status ${response.status}`);
  return data;
}

export const loadInfo = async () => read(await fetch("api/info"));

export const chat = async (body) =>
  read(await fetch("api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
