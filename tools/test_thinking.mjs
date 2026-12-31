// Thinking-function regression test: loads product/extensions/pi-remote.ts with a mock pi
// in an isolated temp env and checks that
//   - the thinking-level API (get_available_thinking_levels / set_thinking_level /
//     cycle_thinking_level / get_state) works over the bridge,
//   - a thinking-bearing assistant message is forwarded and can be rendered,
//   - live thinking_delta + text_delta streaming keeps the thinking bubble (the
//     1.9.18 fix: text_delta used to drop it).
// The DOM-level checks (bubble renders, expands, syntax-colored code inside) need
// puppeteer-core + a Chrome executable; they are skipped when either is missing.
// Run from the repo root:  node --experimental-strip-types tools/test_thinking.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { register, createRequire } from "node:module";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "appello-thinking-"));
const port = await new Promise((res, rej) => {
  const s = net.createServer();
  s.once("error", rej);
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
});
const TOKEN = "thinking-token";

Object.assign(process.env, {
  PI_REMOTE_PORT: String(port),
  PI_REMOTE_HOST: "127.0.0.1",
  PI_REMOTE_TOKEN: TOKEN,
  PI_CODING_AGENT_DIR: tmp,
  PI_LAUNCHERS_DIR: path.join(tmp, "launchers"),
  PI_REMOTE_WEB: path.resolve("web"),
});
delete process.env.APPELLO_MULTI_SESSION_CHILD;
delete process.env.APPELLO_PARENT_PORT;

const base = `http://127.0.0.1:${port}`;
const url = (p) => base + p + (p.includes("?") ? "&" : "?") + "token=" + encodeURIComponent(TOKEN);

// ---- mock pi ----
const handlers = new Map();
const tools = new Map();
let LEVEL = "medium";
const pi = {
  on(n, f) { if (!handlers.has(n)) handlers.set(n, []); handlers.get(n).push(f); },
  registerTool(t) { tools.set(t.name, t); },
  registerCommand() {},
  getThinkingLevel: () => LEVEL,
  setThinkingLevel: (l) => { LEVEL = l; },
  getSettings: () => ({}),
  sendUserMessage() {},
  setModel() {},
  setSessionName() {},
  getActiveTools: () => [...tools.keys()],
  getAllTools: () => [...tools.keys()].map((n) => ({ name: n })),
  exec: async () => ({ code: 0, stdout: "", stderr: "" }),
};

// Stub @earendil-works/pi-coding-agent so the extension can value-import it.
const stub = path.join(tmp, "pi-stub.mjs");
fs.writeFileSync(stub, 'export const SHELL_COMMAND_ENV_VAR = "PI_SHELL_COMMAND";\nexport function getShellConfig() { return { shell: process.env.COMSPEC || "cmd.exe", args: ["/c"], commandTransport: "argv" }; }\n');
const loader = path.join(tmp, "pi-loader.mjs");
fs.writeFileSync(loader, 'export async function resolve(specifier, context, nextResolve) { if (specifier === "@earendil-works/pi-coding-agent") return { url: ' + JSON.stringify(pathToFileURL(stub).href) + ', shortCircuit: true }; return nextResolve(specifier, context); }\n');
register(pathToFileURL(loader).href);

const mod = await import(pathToFileURL(path.resolve("product/extensions/pi-remote.ts")).href);
mod.default(pi);

const sessionFile = path.join(tmp, "sessions", "2026-01-01T00-00-00-000Z_think.jsonl");
fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
const BRANCH = [];
const ctx = {
  cwd: tmp,
  model: { id: "m", name: "M", provider: "t" },
  sessionManager: { getSessionFile: () => sessionFile, getCwd: () => tmp, getSessionId: () => "think", getBranch: () => BRANCH, getEntries: () => [], getSessionName: () => "", getSessionDir: () => path.dirname(sessionFile) },
  isIdle: () => true,
  ui: { notify() {}, setStatus() {} },
};
const emit = async (ev) => { for (const fn of handlers.get(ev.type) || []) { try { await fn(ev, ctx); } catch (e) { /* ignore */ } } };
for (const fn of handlers.get("session_start") || []) await fn({}, ctx);

// Wait for the server to come up.
for (let i = 0; i < 100; i++) { try { const r = await fetch(url("/version"), { signal: AbortSignal.timeout(400) }); if (r.ok) break; } catch { /* retry */ } await new Promise((r) => setTimeout(r, 100)); }

// ---- SSE response capture ----
// /cmd answers 204; the reply arrives on the SSE stream as {type:"response",command,data}.
const sse = await fetch(url("/events"), { headers: { Accept: "text/event-stream" } });
const sseReader = sse.body.getReader();
const dec = new TextDecoder();
let sseBuf = "";
const responders = new Map();
(async () => {
  for (;;) {
    const { value, done } = await sseReader.read();
    if (done) break;
    sseBuf += dec.decode(value, { stream: true });
    let i;
    while ((i = sseBuf.indexOf("\n\n")) >= 0) {
      const chunk = sseBuf.slice(0, i); sseBuf = sseBuf.slice(i + 2);
      const m = /^data: (.*)$/m.exec(chunk);
      if (!m) continue;
      let ev; try { ev = JSON.parse(m[1]); } catch { continue; }
      if (ev.type === "response") { const rs = responders.get(ev.command); if (rs) { responders.delete(ev.command); rs(ev.data); } }
    }
  }
})().catch(() => {});
const post = async (body) => new Promise((resolve) => {
  responders.set(body.type, resolve);
  fetch(url("/cmd"), { method: "POST", body: JSON.stringify(body) }).catch(() => {});
  setTimeout(() => resolve({}), 3000).unref?.();
});

let passed = 0;
const ok = (name, extra) => { passed++; console.log("PASS " + name + (extra ? " " + JSON.stringify(extra) : "")); };

// ---------- 1. thinking-level API over the bridge ----------
{
  const levels = await post({ type: "get_available_thinking_levels" });
  assert.ok(Array.isArray(levels.levels) && levels.levels.includes("medium") && levels.levels.includes("off"), "levels: " + JSON.stringify(levels));
  ok("get_available_thinking_levels lists levels", levels.levels);

  await post({ type: "set_thinking_level", level: "high" });
  assert.equal(LEVEL, "high");
  ok("set_thinking_level high reaches pi");

  await post({ type: "cycle_thinking_level" });
  ok("cycle_thinking_level responds", { level: LEVEL });

  const st = await post({ type: "get_state" });
  assert.equal(st.thinkingLevel, LEVEL, "get_state.thinkingLevel");
  ok("get_state reports the current thinking level", { thinkingLevel: st.thinkingLevel });

  await post({ type: "set_thinking_level", level: "medium" });
  ok("set_thinking_level medium ok");
}

// ---------- 2. a thinking-bearing assistant message is forwarded ----------
{
  const thinking = [
    "First check the `renderHistory` path in `web/index.html`.",
    "",
    "```js",
    "function renderHistory(messages) {",
    "  const chat = document.getElementById(\"chat\");",
    "  chat.innerHTML = \"\"; // authoritative rebuild",
    "}",
    "```",
    "",
    "**Then** verify the bubble collapses.",
    "",
    "- inline code like `md()`",
    "- a plain bullet",
  ].join("\n");
  const msg = { role: "assistant", content: [{ type: "thinking", thinking }, { type: "text", text: "The answer text." }], stopReason: "stop", usage: { input: 5, output: 5 }, timestamp: Date.now() };
  const entry = { type: "message", id: "t1", parentId: null, timestamp: new Date().toISOString(), message: msg };
  BRANCH.push(entry);
  fs.appendFileSync(sessionFile, JSON.stringify({ type: "session", id: "think", timestamp: new Date().toISOString(), cwd: tmp }) + "\n" + JSON.stringify(entry) + "\n");

  // get_messages must return the thinking part intact.
  const gm = await post({ type: "get_messages", rid: 1 });
  const found = (gm.messages || []).some((m) => m.role === "assistant" && Array.isArray(m.content) && m.content.some((c) => c.type === "thinking" && c.thinking.includes("renderHistory")));
  assert.ok(found, "thinking part present in get_messages");
  ok("get_messages returns the thinking part");
}

// ---------- 3. DOM checks (skipped without puppeteer + chrome) ----------
let puppeteer = null;
let chromePath = null;
try {
  const req = createRequire(path.resolve("package.json"));
  puppeteer = req("puppeteer-core");
  for (const p of ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe"]) {
    if (fs.existsSync(p)) { chromePath = p; break; }
  }
} catch { /* no puppeteer */ }

if (puppeteer && chromePath) {
  const browser = await puppeteer.launch({ executablePath: chromePath, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1000, height: 760 });
  await page.goto(base + "/?token=" + TOKEN, { waitUntil: "domcontentloaded" });
  await page.waitForFunction("typeof historyLoaded !== 'undefined' && historyLoaded === true", { timeout: 20000 });
  await new Promise((r) => setTimeout(r, 400));

  // thinking bubble rendered from history, collapsed by default
  const initial = await page.evaluate("(function(){ var d=document.querySelector('.msg.assistant details.thinking'); return { n: document.querySelectorAll('details.thinking').length, open: d ? d.open : null }; })()");
  assert.equal(initial.n, 1, "one thinking bubble from history");
  assert.equal(initial.open, false, "collapsed by default");
  ok("thinking bubble rendered from history, collapsed");

  // click to expand
  await page.evaluate("document.querySelector('.msg.assistant details.thinking summary').click()");
  await new Promise((r) => setTimeout(r, 200));
  const afterClick = await page.evaluate("(function(){ var d=document.querySelector('.msg.assistant details.thinking'); var t=d.querySelector('.tbody'); return { open: d.open, k: t.querySelectorAll('.k').length, s: t.querySelectorAll('.s').length, code: t.querySelectorAll('.codeblock').length, inline: t.querySelectorAll('code').length, strong: t.querySelectorAll('strong').length, li: t.querySelectorAll('li').length }; })()");
  assert.equal(afterClick.open, true);
  assert.ok(afterClick.code === 1 && afterClick.k >= 2, "fenced code highlighted: " + JSON.stringify(afterClick));
  assert.ok(afterClick.s >= 1, "strings colored");
  assert.ok(afterClick.inline >= 2, "inline code styled");
  assert.equal(afterClick.strong, 1);
  assert.equal(afterClick.li, 2);
  ok("expand + console-style markdown inside thinking", afterClick);

  // live streaming: thinking_delta then text_delta must BOTH keep the bubble (1.9.18 fix)
  await emit({ type: "agent_start" });
  await emit({ type: "message_start", message: { role: "assistant", content: [], stopReason: "stop", usage: { input: 1, output: 1 }, timestamp: Date.now() } });
  await emit({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", delta: "Live thinking delta one. " } });
  await emit({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", delta: "Delta two with `inline code`." } });
  await emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "Live answer. " } });
  await new Promise((r) => setTimeout(r, 300));
  const midStream = await page.evaluate("(function(){ var ds=Array.prototype.slice.call(document.querySelectorAll('details.thinking')); var d=ds[ds.length-1]; return { n: ds.length, open: d ? d.open : null, hasInline: d ? d.querySelectorAll('code').length : 0 }; })()");
  assert.equal(midStream.n, 2, "two thinking bubbles (history + live): " + JSON.stringify(midStream));
  assert.equal(midStream.open, true, "live bubble open");
  assert.ok(midStream.hasInline >= 1, "live inline code rendered");
  ok("live thinking streams and survives text_delta (1.9.18 fix)", midStream);

  // message_end keeps one bubble per thinking part
  const full = { role: "assistant", content: [{ type: "thinking", thinking: "Live thinking delta one. Delta two with `inline code`." }, { type: "text", text: "Live answer. " }], stopReason: "stop", usage: { input: 2, output: 2 }, timestamp: Date.now() };
  BRANCH.push({ type: "message", id: "t2", parentId: "t1", timestamp: new Date().toISOString(), message: full });
  await emit({ type: "message_end", message: full });
  await emit({ type: "agent_end", messages: [full] });
  await new Promise((r) => setTimeout(r, 300));
  const afterEnd = await page.evaluate("(function(){ var ds=Array.prototype.slice.call(document.querySelectorAll('.msg.assistant details.thinking')); var last=ds[ds.length-1]; return { n: ds.length, lastOpen: last ? last.open : null, lastText: last ? last.textContent.slice(0, 60) : '' }; })()");
  assert.equal(afterEnd.n, 2, "one bubble per thinking part");
  assert.ok(afterEnd.lastText.includes("Live thinking delta one"), "final thinking text matches the stream");
  ok("message_end keeps one bubble per thinking part", afterEnd);

  // reload keeps the thinking blocks
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction("typeof historyLoaded !== 'undefined' && historyLoaded === true", { timeout: 20000 });
  await new Promise((r) => setTimeout(r, 400));
  const afterReload = await page.evaluate("(function(){ return { n: document.querySelectorAll('details.thinking').length }; })()");
  assert.equal(afterReload.n, 2, "both thinking bubbles survive a reload");
  ok("thinking blocks survive a reload", afterReload);

  await browser.close();
} else {
  console.log("SKIP DOM checks (puppeteer-core or Chrome not available)");
}

console.log("\nTHINKING TEST: " + passed + " passed");
process.exit(0);
