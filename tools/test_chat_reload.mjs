// Chat reload regression test: loads product/extensions/pi-remote.ts with a mock pi
// in an isolated temp env and checks that the SSE stream does not replay old events
// when asked not to, keeps streaming deltas out of the replay buffer, and echoes the
// get_messages request id.
// Run from the repo root:  node --experimental-strip-types tools/test_chat_reload.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { register } from "node:module";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "appello-chat-reload-"));
const port = await new Promise((res, rej) => {
  const s = net.createServer();
  s.once("error", rej);
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
});
const TOKEN = "chat-reload-token";
process.env.PI_REMOTE_PORT = String(port);
process.env.PI_REMOTE_HOST = "127.0.0.1";
process.env.PI_REMOTE_TOKEN = TOKEN;
process.env.PI_CODING_AGENT_DIR = tmp;
process.env.PI_LAUNCHERS_DIR = path.join(tmp, "launchers");
process.env.PI_REMOTE_WEB = path.resolve("web");
delete process.env.APPELLO_MULTI_SESSION_CHILD;
delete process.env.APPELLO_PARENT_PORT;

const base = `http://127.0.0.1:${port}`;
const url = (p) => base + p + (p.includes("?") ? "&" : "?") + "token=" + encodeURIComponent(TOKEN);

const handlers = new Map();
const tools = new Map();
function on(name, fn) { if (!handlers.has(name)) handlers.set(name, []); handlers.get(name).push(fn); }
const pi = {
  on,
  registerTool(t) { tools.set(t.name, t); },
  registerCommand() {},
  getThinkingLevel: () => "medium",
  setThinkingLevel() {},
  getSettings: () => ({}),
  sendUserMessage() {},
  setModel() {},
  setSessionName() {},
  getActiveTools: () => [...tools.keys()],
  getAllTools: () => [...tools.keys()].map((n) => ({ name: n })),
  exec: async () => ({ code: 0, stdout: "", stderr: "" }),
};
// The extension value-imports @earendil-works/pi-coding-agent (only for background
// bash config); map it to a tiny stub so this smoke test runs outside a pi process.
const stub = path.join(tmp, "pi-stub.mjs");
fs.writeFileSync(stub, "export const SHELL_COMMAND_ENV_VAR = \"PI_SHELL_COMMAND\";\nexport function getShellConfig() { return { shell: process.env.COMSPEC || \"cmd.exe\", args: [\"/c\"], commandTransport: \"argv\" }; }\n");
const loader = path.join(tmp, "pi-loader.mjs");
fs.writeFileSync(loader, "export async function resolve(specifier, context, nextResolve) {\n  if (specifier === \"@earendil-works/pi-coding-agent\") return { url: " + JSON.stringify(pathToFileURL(stub).href) + ", shortCircuit: true };\n  return nextResolve(specifier, context);\n}\n");
register(pathToFileURL(loader).href);

const mod = await import(pathToFileURL(path.resolve("product/extensions/pi-remote.ts")).href);
mod.default(pi);

const sessionFile = path.join(tmp, "sessions", "2026-01-01T00-00-00-000Z_chat-reload.jsonl");
fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
const ctx = {
  cwd: tmp,
  model: { id: "test-model", name: "Test", provider: "test" },
  sessionManager: {
    getSessionFile: () => sessionFile, getCwd: () => tmp, getSessionId: () => "chat-reload",
    getBranch: () => [], getEntries: () => [], getSessionName: () => "", getSessionDir: () => path.dirname(sessionFile),
  },
  isIdle: () => true,
  ui: { notify() {}, setStatus() {} },
};
for (const fn of handlers.get("session_start") || []) await fn({}, ctx);

async function waitUp() {
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(url("/version"), { signal: AbortSignal.timeout(400) }); if (r.ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("bridge did not start");
}
await new Promise((r) => setTimeout(r, 250));
await waitUp();

// --- SSE client helper ---
import { get as httpGet } from "node:http";
function openSse(query) {
  return new Promise((resolve, reject) => {
    const req = httpGet({ host: "127.0.0.1", port, path: "/events?token=" + encodeURIComponent(TOKEN) + query, headers: { Accept: "text/event-stream" } }, (res) => {
      if (res.statusCode !== 200) { reject(new Error("SSE status " + res.statusCode)); return; }
      const events = [];
      res.setEncoding("utf8");
      let buf = "";
      res.on("data", (chunk) => {
        buf += chunk;
        let at;
        while ((at = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, at);
          buf = buf.slice(at + 2);
          for (const line of block.split("\n")) {
            if (!line.startsWith("data:")) continue;
            try { events.push(JSON.parse(line.slice(5).trimStart())); } catch { /* ignore */ }
          }
        }
      });
      resolve({ req, res, events, close: () => { try { req.destroy(); } catch { /* gone */ } try { res.destroy(); } catch { /* gone */ } } });
    });
    req.on("error", reject);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const emit = async (ev) => { for (const fn of handlers.get(ev.type) || []) await fn(ev, ctx); };
const BRANCH = [];
ctx.sessionManager.getBranch = () => BRANCH;
const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok: !!ok }); console.log((ok ? "PASS " : "FAIL ") + name + (!ok && detail !== undefined ? " " + JSON.stringify(detail) : "")); };
const tag = Date.now();
const update = () => ({ type: "message_update", sessionFile, message: { role: "assistant", content: [{ type: "text", text: "x".repeat(200) }] }, assistantMessageEvent: { type: "text_delta", delta: "x".repeat(20) } });

// 1) flood deltas + normal events BEFORE any client connects
await emit({ type: "agent_start" });
for (let i = 0; i < 30; i++) await emit(update());
await emit({ type: "message_end", sessionFile, message: { role: "assistant", content: [{ type: "text", text: "final answer " + tag }], stopReason: "stop" } });

// replay=0: the stream starts empty (the UI rebuilds from get_messages)
const live0 = await openSse("&replay=0");
await sleep(250);
check("/events?replay=0 sends no replayed events", live0.events.length === 0, live0.events.map((e) => e.type));
await emit({ type: "message_start", sessionFile, message: { role: "user", content: [{ type: "text", text: "live after connect " + tag }] } });
await sleep(250);
check("/events?replay=0 still delivers live events", live0.events.some((e) => e.type === "message_start"), live0.events.map((e) => e.type));
live0.close();

// 2) default stream (older clients) gets a replay, but never the streaming deltas
const legacy = await openSse("");
await sleep(400);
check("legacy replay carries the message_end", legacy.events.some((e) => e.type === "message_end"), legacy.events.map((e) => e.type));
check("legacy replay never contains message_update deltas", !legacy.events.some((e) => e.type === "message_update"), legacy.events.map((e) => e.type));
check("legacy replay carries earlier non-delta events", legacy.events.some((e) => e.type === "agent_start"), legacy.events.map((e) => e.type));
legacy.close();

BRANCH.push({ type: "message", id: "m1", message: { role: "assistant", content: [{ type: "text", text: "kept in history " + tag }] } });
// 3) get_messages echoes the caller's rid and the messages
const rid = 4242 + Number(String(tag).slice(-4));
const ridClient = await openSse("&replay=0");
await fetch(url("/cmd"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "get_messages", rid }) });
await sleep(400);
const gm = ridClient.events.find((e) => e.type === "response" && e.command === "get_messages");
check("get_messages response echoes rid", !!gm && !!gm.data && gm.data.rid === rid, gm && gm.data && gm.data.rid);
check("get_messages response carries the session messages", !!gm && Array.isArray(gm.data.messages) && gm.data.messages.length > 0, gm && gm.data && gm.data.messages && gm.data.messages.length);
ridClient.close();

const failed = checks.filter((c) => !c.ok).length;
console.log("\nCHAT RELOAD TEST: " + (checks.length - failed) + "/" + checks.length + " passed");
process.exit(failed ? 1 : 0);
