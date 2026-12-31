// Remote-control smoke test: loads product/extensions/pi-remote.ts with a mock pi
// in an isolated temp env, then drives the rc routes / tools / gate over HTTP.
// Run from the repo root:  node --experimental-strip-types tools/rc-smoke.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { register } from "node:module";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "appello-rc-smoke-"));
const port = await new Promise((res, rej) => {
  const s = net.createServer();
  s.once("error", rej);
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
});
const TOKEN = "rc-smoke-token";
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

const sessionFile = path.join(tmp, "sessions", "2026-01-01T00-00-00-000Z_rcsmoke.jsonl");
fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
const ctx = {
  cwd: tmp,
  model: { id: "test-model", name: "Test", provider: "test" },
  sessionManager: {
    getSessionFile: () => sessionFile, getCwd: () => tmp, getSessionId: () => "rcsmoke",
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

let passed = 0;
const ok = (name, extra) => { passed++; console.log("PASS " + name + (extra ? " " + JSON.stringify(extra) : "")); };

// --- 1. version flag ---
{
  const v = await (await fetch(url("/version"))).json();
  assert.ok(v.features.includes("remote-control"), "features: " + JSON.stringify(v.features));
  ok("/version lists remote-control");
}

// --- 2. /cmd origin guard ---
{
  const post = (headers) => fetch(url("/cmd"), { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ type: "get_state" }) });
  assert.equal((await post({ Origin: "http://evil.example" })).status, 403);
  assert.equal((await post({ Origin: "null" })).status, 403);
  assert.equal((await post({ "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await post({ Origin: `http://127.0.0.1:${port}`, "Sec-Fetch-Site": "same-origin" })).status, 204);
  assert.equal((await post({})).status, 204);
  ok("/cmd rejects cross-origin and opaque-origin POSTs, allows same-origin and headerless");
}

// --- 3. tool registration + gate when disarmed ---
{
  const names = [...tools.keys()].filter((n) => n.startsWith("rc_"));
  assert.equal(names.length, 9, "rc tools: " + names.join(","));
  const res = [];
  for (const fn of handlers.get("tool_call") || []) {
    const r = await fn({ toolName: "rc_mouse_move", input: { x: 1, y: 1 } }, ctx);
    if (r) res.push(r);
  }
  assert.ok(res.some((r) => r.block === true && /Remote control is OFF/.test(String(r.reason))), JSON.stringify(res));
  await assert.rejects(() => tools.get("rc_mouse_move").execute("t1", { x: 1, y: 1 }, null, null, ctx), /Remote control is OFF/);
  ok("9 rc_* tools registered; gate blocks + execute refused while OFF");
}

const nonce = "a".repeat(64);
const poll = (n = nonce) => fetch(url("/rc_poll"), { headers: { "x-rc-nonce": n } });
const result = (body) => fetch(url("/rc_result"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// --- 4. arming + session check + poll ---
{
  const r = await fetch(url("/rc_arm"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nonce, sessionFile }) });
  assert.equal(r.status, 204);
  assert.equal((await poll("wrong")).status, 403);
  assert.equal((await poll()).status, 204); // empty queue
  let gated = undefined;
  for (const fn of handlers.get("tool_call") || []) gated = await fn({ toolName: "rc_mouse_move", input: { x: 1, y: 1 } }, ctx);
  assert.equal(gated, undefined, "gate should allow when armed");
  ok("arm -> 204; wrong nonce -> 403; empty poll -> 204; gate allows");
}

// --- 5. tool call round trip through the queue ---
async function answerOne(expectTool) {
  for (let i = 0; i < 200; i++) {
    const p = await poll();
    if (p.status === 200) {
      const item = await p.json();
      assert.equal(item.tool, expectTool || item.tool);
      await result({ id: item.id, ok: true, data: { done: item.tool, args: item.args } });
      return item;
    }
    assert.equal(p.status, 204, "poll status " + p.status);
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error("no rc item appeared");
}
{
  const p = tools.get("rc_mouse_move").execute("t2", { x: 100, y: 200 }, null, null, ctx);
  const item = await answerOne("rc_mouse_move");
  assert.deepEqual(item.args, { x: 100, y: 200 });
  const out = await p;
  assert.match(out.content[0].text, /"done":"rc_mouse_move"/);
  ok("rc_mouse_move round trip queued -> polled -> result delivered", { id: item.id });
}

// --- 6. approval flow (allow + deny) ---
async function readUntil(pred, ms = 5000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const res = await fetch(url("/events"), { signal: ac.signal });
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const line = block.split("\n").find((l) => l.startsWith("data:"));
        if (!line) continue;
        let ev; try { ev = JSON.parse(line.slice(5)); } catch { continue; }
        if (pred(ev)) { ac.abort(); return ev; }
      }
    }
  } catch (e) { if (e.name !== "AbortError") throw e; }
  finally { clearTimeout(t); }
  throw new Error("event not seen");
}
{
  const p = tools.get("rc_keyboard_key").execute("t3", { combo: "enter" }, null, null, ctx);
  const ev = await readUntil((e) => e.type === "rc_approval_request" && e.tool === "rc_keyboard_key");
  assert.ok(ev.id && ev.reason, "approval event: " + JSON.stringify(ev));
  const r = await fetch(url("/cmd"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "rc_approval", id: ev.id, allow: true }) });
  assert.equal(r.status, 204);
  await answerOne("rc_keyboard_key");
  const out = await p;
  assert.match(out.content[0].text, /rc_keyboard_key/);
  // deny path
  const p2r = tools.get("rc_clipboard_get").execute("t4", {}, null, null, ctx).then((v) => ({ ok: true, v }), (e) => ({ ok: false, msg: String(e.message) }));
  const ev2 = await readUntil((e) => e.type === "rc_approval_request" && e.tool === "rc_clipboard_get");
  await fetch(url("/cmd"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "rc_approval", id: ev2.id, allow: false }) });
  const d2 = await p2r;
  assert.equal(d2.ok, false);
  assert.match(d2.msg, /denied/i);
  ok("approval: enter asks -> allow proceeds; clipboard_get asks -> deny rejects");
}

// --- 7. concurrent execution + multi-item ---
{
  const p1 = tools.get("rc_mouse_move").execute("t5", { x: 1, y: 2 }, null, null, ctx);
  const p2 = tools.get("rc_mouse_move").execute("t6", { x: 3, y: 4 }, null, null, ctx);
  await answerOne("rc_mouse_move");
  await answerOne("rc_mouse_move");
  await Promise.all([p1, p2]);
  ok("two concurrent tool calls each get their own result");
}

// --- 8. step budget (60 per arm) ---
{
  let done = 3 + 1 + 1 + 2; // prior successful calls: t2, keyboard allow, t5, t6 = 4? recompute below
  let successes = 0, failedMsg = "";
  for (let i = 0; i < 70; i++) {
    const p = tools.get("rc_mouse_move").execute("tb" + i, { x: 0, y: 0 }, null, null, ctx);
    const q = p.then(() => ({ ok: true }), (e) => ({ ok: false, msg: String(e.message) }));
    // poll until either an item shows up or the promise rejected
    let settled = null;
    for (let k = 0; k < 400; k++) {
      settled = await Promise.race([q, new Promise((r) => setTimeout(() => r(null), 2))]);
      if (settled) break;
      const pr = await poll();
      if (pr.status === 200) { const it = await pr.json(); await result({ id: it.id, ok: true, data: {} }); }
      else if (pr.status === 403) break;
    }
    settled = settled || await q;
    if (settled.ok) { successes++; continue; }
    failedMsg = settled.msg; break;
  }
  assert.match(failedMsg, /step limit/i, "budget error: " + failedMsg);
  assert.equal((await poll()).status, 403, "arm should be cleared after budget");
  ok("step budget enforced + arm cleared", { extraSuccessesBeforeLimit: successes });
}

// --- 9. re-arm, agent_settled auto-disarms ---
{
  const r = await fetch(url("/rc_arm"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nonce: "b".repeat(64), sessionFile }) });
  assert.equal(r.status, 204);
  for (const fn of handlers.get("agent_settled") || []) await fn({}, ctx);
  assert.equal((await poll("b".repeat(64))).status, 403);
  let blocked = null;
  for (const fn of handlers.get("tool_call") || []) { const x = await fn({ toolName: "rc_mouse_click", input: {} }, ctx); if (x) blocked = x; }
  assert.ok(blocked && blocked.block === true);
  ok("agent_settled auto-disarms (poll 403, gate blocks again)");
}

// --- 10. re-arm, /rc_disarm route, session mismatch ---
{
  const r = await fetch(url("/rc_arm"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nonce: "c".repeat(64), sessionFile }) });
  assert.equal(r.status, 204);
  assert.equal((await fetch(url("/rc_disarm"), { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 204);
  assert.equal((await poll("c".repeat(64))).status, 403);
  ok("/rc_disarm clears the arm");
}

// --- 11. /rc_request rejected when disarmed ---
{
  const r = await fetch(url("/rc_request"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: "x", tool: "rc_mouse_move", args: {}, port }) });
  assert.equal(r.status, 409);
  ok("/rc_request -> 409 while disarmed");
}

console.log("\nRC SMOKE: " + passed + " checks passed");
process.exit(0);
