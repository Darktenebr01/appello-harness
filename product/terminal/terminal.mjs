// Embedded terminal service for Appello Harness.
//
// Runs inside the pi-remote bridge. It owns real Windows pseudo-console
// terminals through node-pty and exposes them over simple authenticated HTTP
// endpoints so the browser UI can render them with xterm.js:
//
//   POST /terminal/create  { kind, cols, rows } -> { ok, id, title, kind, cwd }
//   POST /terminal/input   { id, data }        -> 204
//   POST /terminal/resize  { id, cols, rows }  -> 204
//   POST /terminal/close   { id }              -> 204
//   GET  /terminal/stream?id=...                -> SSE data/exit events
//
// The bridge does token auth before delegating here. node-pty is shipped next
// to this file under node_modules/node-pty, so the same relative layout works
// both in the source checkout and in %USERPROFILE%\.pi\agent\terminal.

import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";

const require = createRequire(import.meta.url);
const MAX_BUFFER_CHUNKS = 800;
const KILL_GRACE_MS = 60_000;
const MAX_BODY_CHARS = 2 * 1024 * 1024;
const VENDOR_FILES = new Set(["xterm.js", "xterm.css", "addon-fit.js"]);
const KINDS = new Set(["cmd", "powershell", "pi"]);
const TITLES = { cmd: "cmd.exe", powershell: "powershell.exe", pi: "pi" };

let ptyCache = null;
function loadPty() {
  if (ptyCache) return ptyCache;
  try {
    ptyCache = require("node-pty");
    return ptyCache;
  } catch (err) {
    throw new Error("Embedded terminal support is not installed (node-pty): " + (err && err.message ? err.message : String(err)));
  }
}

function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizeKind(value) {
  const k = String(value || "").trim().toLowerCase();
  if (k === "pwsh" || k === "ps" || k === "powershell.exe") return "powershell";
  if (k === "cmd.exe") return "cmd";
  return KINDS.has(k) ? k : "cmd";
}

function shellSpec(kind) {
  if (process.platform === "win32") {
    if (kind === "powershell") return { file: "powershell.exe", args: ["-NoLogo"] };
    if (kind === "pi") return { file: "powershell.exe", args: ["-NoLogo", "-NoExit", "-Command", "pi"] };
    return { file: process.env.ComSpec || "cmd.exe", args: ["/Q"] };
  }
  const shell = process.env.SHELL || "/bin/bash";
  if (kind === "pi") return { file: shell, args: ["-lc", "pi"] };
  return { file: shell, args: [] };
}

function terminalEnv() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string") env[key] = value;
  }
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === "path") || "PATH";
  const agentBin = join(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"), "bin");
  if (existsSync(agentBin)) {
    const delim = process.platform === "win32" ? ";" : ":";
    env[pathKey] = agentBin + delim + (env[pathKey] || "");
  }
  if (!env.TERM) env.TERM = "xterm-256color";
  if (!env.COLORTERM) env.COLORTERM = "truecolor";
  return env;
}

function sendJson(res, status, value) {
  if (res.writableEnded) return;
  const body = JSON.stringify(value);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}

async function readJson(req) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_BODY_CHARS) throw new Error("request body too large");
  }
  if (!body.trim()) return {};
  const value = JSON.parse(body);
  return value && typeof value === "object" ? value : {};
}

function sseWrite(res, seq, payload) {
  try {
    if (!res.writableEnded) res.write("id: " + seq + "\ndata: " + JSON.stringify(payload) + "\n\n");
  } catch { /* client went away */ }
}

export function createTerminalService(options = {}) {
  const webDir = options.webDir || join(process.cwd(), "web");
  const getCwd = typeof options.getCwd === "function" ? options.getCwd : async () => process.cwd();
  const sessions = new Map();

  function killSession(id, reason) {
    const session = sessions.get(id);
    if (!session) return;
    session.closed = true;
    sessions.delete(id);
    if (session.killTimer) clearTimeout(session.killTimer);
    try { session.pty.kill(); } catch { /* already gone */ }
    for (const stream of session.streams) {
      try { stream.res.end(); } catch { /* gone */ }
    }
    session.streams.clear();
  }

  function killAll() {
    for (const id of Array.from(sessions.keys())) killSession(id, "shutdown");
  }

  function broadcast(session, payload) {
    for (const stream of session.streams) sseWrite(stream.res, payload.seq, payload.body);
  }

  function appendOutput(session, data) {
    if (!data || session.closed) return;
    session.seq += 1;
    session.buffer.push({ seq: session.seq, data });
    if (session.buffer.length > MAX_BUFFER_CHUNKS) {
      session.buffer.splice(0, session.buffer.length - MAX_BUFFER_CHUNKS);
    }
    broadcast(session, { seq: session.seq, body: { type: "data", data } });
  }

  async function createTerminal(kindValue, colsValue, rowsValue, cwdOverride) {
    const pty = loadPty();
    const kind = normalizeKind(kindValue);
    let cwd = cwdOverride || (await getCwd());
    try {
      if (!cwd || !existsSync(cwd)) cwd = homedir();
    } catch { cwd = homedir(); }
    const spec = shellSpec(kind);
    const cols = clamp(colsValue, 20, 500, 120);
    const rows = clamp(rowsValue, 5, 200, 30);
    const id = randomBytes(8).toString("hex");
    const proc = pty.spawn(spec.file, spec.args, {
      name: "xterm-256color",
      cols,
      rows,
      cwd,
      env: terminalEnv(),
    });
    const session = {
      id, kind, title: TITLES[kind], cwd,
      pty: proc,
      seq: 0,
      buffer: [],
      streams: new Set(),
      hadStream: false,
      exited: false,
      exitSeq: 0,
      exitInfo: null,
      killTimer: null,
      closed: false,
    };
    sessions.set(id, session);
    proc.onData((data) => appendOutput(session, String(data)));
    proc.onExit((ev) => {
      if (session.closed) return;
      session.exited = true;
      session.exitSeq = session.seq + 1;
      session.seq = session.exitSeq;
      session.exitInfo = { code: ev && ev.exitCode != null ? ev.exitCode : null, signal: ev && ev.signal != null ? ev.signal : null };
      broadcast(session, { seq: session.exitSeq, body: { type: "exit", code: session.exitInfo.code, signal: session.exitInfo.signal } });
    });
    return { id, kind, title: session.title, cwd };
  }

  function serveVendor(req, res, url) {
    const name = basename(decodeURIComponent(url.pathname.slice("/vendor/".length)));
    if (!VENDOR_FILES.has(name)) { sendJson(res, 404, { ok: false, error: "not found" }); return; }
    try {
      const data = readFileSync(join(webDir, "vendor", name));
      const type = extname(name).toLowerCase() === ".css" ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8";
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
      res.end(data);
    } catch (err) {
      sendJson(res, 404, { ok: false, error: String(err && err.message ? err.message : err) });
    }
  }

  async function handleRequest(req, res, url) {
    const path = url.pathname;
    if (path.startsWith("/vendor/")) { serveVendor(req, res, url); return true; }

    if (path === "/terminal/create" && req.method === "POST") {
      const body = await readJson(req);
      const created = await createTerminal(body.kind, body.cols, body.rows, body.cwd);
      sendJson(res, 200, { ok: true, ...created });
      return true;
    }
    if (path === "/terminal/input" && req.method === "POST") {
      const body = await readJson(req);
      const session = sessions.get(String(body.id || ""));
      if (!session) { sendJson(res, 404, { ok: false, error: "terminal not found" }); return true; }
      if (!session.exited) {
        const data = String(body.data == null ? "" : body.data);
        if (data) { try { session.pty.write(data); } catch { /* exited */ } }
      }
      res.writeHead(204); res.end(); return true;
    }
    if (path === "/terminal/resize" && req.method === "POST") {
      const body = await readJson(req);
      const session = sessions.get(String(body.id || ""));
      if (!session) { sendJson(res, 404, { ok: false, error: "terminal not found" }); return true; }
      if (!session.exited) {
        try { session.pty.resize(clamp(body.cols, 20, 500, 120), clamp(body.rows, 5, 200, 30)); } catch { /* gone */ }
      }
      res.writeHead(204); res.end(); return true;
    }
    if (path === "/terminal/close" && req.method === "POST") {
      const body = await readJson(req);
      killSession(String(body.id || ""), "close");
      res.writeHead(204); res.end(); return true;
    }
    if (path === "/terminal/stream" && req.method === "GET") {
      const id = url.searchParams.get("id") || "";
      const session = sessions.get(id);
      if (!session) { sendJson(res, 404, { ok: false, error: "terminal not found" }); return true; }
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      res.write("retry: 2000\n\n");
      const lastRaw = req.headers["last-event-id"];
      const since = lastRaw == null ? 0 : (Number(lastRaw) || 0);
      for (const rec of session.buffer) {
        if (rec.seq > since) sseWrite(res, rec.seq, { type: "data", data: rec.data });
      }
      if (session.exited && session.exitSeq > since) {
        sseWrite(res, session.exitSeq, { type: "exit", code: session.exitInfo ? session.exitInfo.code : null, signal: session.exitInfo ? session.exitInfo.signal : null });
      }
      const stream = { res };
      session.streams.add(stream);
      session.hadStream = true;
      if (session.killTimer) { clearTimeout(session.killTimer); session.killTimer = null; }
      const keepAlive = setInterval(() => {
        try { if (!res.writableEnded) res.write(": ping\n\n"); } catch { /* gone */ }
      }, 15_000);
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        clearInterval(keepAlive);
        session.streams.delete(stream);
        if (session.streams.size === 0 && !session.exited && !session.closed) {
          if (session.killTimer) clearTimeout(session.killTimer);
          session.killTimer = setTimeout(() => {
            if (session.streams.size === 0) killSession(session.id, "stream-timeout");
          }, KILL_GRACE_MS);
          if (typeof session.killTimer.unref === "function") session.killTimer.unref();
        }
      };
      req.on("close", cleanup);
      res.on("close", cleanup);
      res.on("error", cleanup);
      return true;
    }
    sendJson(res, 404, { ok: false, error: "not found" });
    return true;
  }

  return {
    handle: async (req, res, url) => {
      try {
        return await handleRequest(req, res, url);
      } catch (err) {
        if (!res.headersSent) sendJson(res, 500, { ok: false, error: String(err && err.message ? err.message : err) });
        else { try { res.end(); } catch { /* gone */ } }
        return true;
      }
    },
    create: createTerminal,
    killAll,
    list: () => Array.from(sessions.values()).map((s) => ({ id: s.id, kind: s.kind, title: s.title, cwd: s.cwd, exited: s.exited })),
  };
}
