// Host-terminal helper for Appello Harness.
//
// The desktop shell starts this file instead of a visible console. It spawns
// the connected pi TUI inside a pseudo-console (node-pty) and serves that
// terminal on a random loopback port. The bridge extension proxies the stream
// to the workspace so the left chat and the auto-opened pi tab are the same
// session, while no external console window is created.

import { createServer } from "node:http";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { timingSafeEqual } from "node:crypto";

const require = createRequire(import.meta.url);
const MAX_BUFFER_CHUNKS = 800;
const MAX_BODY_CHARS = 256 * 1024;
const FIXED_PORT = Number(process.env.APPELLO_HOST_TERMINAL_FIXED_PORT || 0);

const agentDir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
const tokenFile = join(agentDir, "pi-remote-token");
const TOKEN = (() => {
  const fromEnv = String(process.env.PI_REMOTE_TOKEN || "").trim();
  if (fromEnv) return fromEnv;
  try {
    return readFileSync(tokenFile, "utf8").trim();
  } catch {
    return "";
  }
})();

function tokenMatches(candidate) {
  if (!candidate || !TOKEN) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

function authorized(req, url) {
  const auth = String(req.headers.authorization || "");
  const bearer = /^Bearer\s+(.+)$/i.exec(auth);
  return tokenMatches(url.searchParams.get("token") || "") || tokenMatches(bearer ? bearer[1] : "");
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

function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function ptyEnv(port) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string") env[key] = value;
  }
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === "path") || "PATH";
  const binDir = join(agentDir, "bin");
  if (existsSync(binDir)) {
    const delim = process.platform === "win32" ? ";" : ":";
    env[pathKey] = binDir + delim + (env[pathKey] || "");
  }
  env.APPELLO_HOST_TERMINAL_PORT = String(port);
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  return env;
}

function piSpawnSpec() {
  let extra = [];
  try {
    const parsed = JSON.parse(process.env.APPELLO_PI_ARGS || "[]");
    if (Array.isArray(parsed)) extra = parsed.filter((a) => typeof a === "string");
  } catch { /* no extra args */ }
  if (process.platform === "win32") {
    const quote = (s) => /[\s"&|<>^]/.test(s) ? '"' + String(s).replace(/"/g, '""') + '"' : String(s);
    return {
      file: process.env.ComSpec || "cmd.exe",
      args: ["/d", "/s", "/c", ["pi", ...extra.map(quote)].join(" ")],
    };
  }
  const quote = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
  return {
    file: process.env.SHELL || "/bin/sh",
    args: ["-lc", ["pi", ...extra.map(quote)].join(" ")],
  };
}

let ptyLib = null;
try {
  ptyLib = require("node-pty");
} catch (err) {
  // If the PTY library is not present, launching directly still keeps the
  // connected pi alive; only the in-harness terminal stream is unavailable.
  try {
    const { spawn } = require("node:child_process");
    const fallbackSpec = piSpawnSpec();
    const child = spawn(fallbackSpec.file, fallbackSpec.args, {
      cwd: process.cwd(),
      env: ptyEnv(0),
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();
  } catch { /* nothing else to do */ }
  console.error("host-pty: node-pty unavailable: " + (err && err.message ? err.message : String(err)));
  process.exit(1);
}

let cols = 100;
let rows = 30;
let seq = 0;
let exited = false;
let proc = null;
const buffer = [];
const clients = new Set();

function sseFrame(entry) {
  return "id: " + entry.seq + "\ndata: " + JSON.stringify(entry.payload) + "\n\n";
}

function broadcast(payload) {
  seq += 1;
  const entry = { seq, payload };
  buffer.push(entry);
  if (buffer.length > MAX_BUFFER_CHUNKS) buffer.splice(0, buffer.length - MAX_BUFFER_CHUNKS);
  const frame = sseFrame(entry);
  for (const res of clients) {
    try {
      if (!res.writableEnded) res.write(frame);
    } catch { /* client went away */ }
  }
}

async function handle(req, res, url) {
  if (!authorized(req, url)) {
    sendJson(res, 401, { ok: false, error: "unauthorized" });
    return;
  }
  if (url.pathname === "/info") {
    sendJson(res, 200, {
      ok: true,
      running: !exited,
      pid: proc ? proc.pid : null,
      cols,
      rows,
      port: server.address() && typeof server.address() === "object" ? server.address().port : 0,
    });
    return;
  }
  if (url.pathname === "/stream" && req.method === "GET") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write(": connected\n\n");
    // A fresh subscriber is usually a TUI that was switched in by the bridge;
    // skip stale incremental frames and let the caller force a full redraw.
    if (url.searchParams.get("fresh") !== "1") {
      for (const entry of buffer) {
        try { res.write(sseFrame(entry)); } catch { /* ignore */ }
      }
    }
    clients.add(res);
    req.on("close", () => clients.delete(res));
    res.on("close", () => clients.delete(res));
    return;
  }
  if (url.pathname === "/input" && req.method === "POST") {
    const body = await readJson(req);
    const data = String(body.data == null ? "" : body.data);
    if (data && proc && !exited) {
      try { proc.write(data); } catch { /* exited */ }
    }
    res.writeHead(204);
    res.end();
    return;
  }
  if (url.pathname === "/resize" && req.method === "POST") {
    const body = await readJson(req);
    cols = clamp(body.cols, 20, 500, cols);
    rows = clamp(body.rows, 5, 200, rows);
    if (proc && !exited) {
      try { proc.resize(cols, rows); } catch { /* exited */ }
    }
    res.writeHead(204);
    res.end();
    return;
  }
  sendJson(res, 404, { ok: false, error: "not found" });
}

const server = createServer((req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  handle(req, res, url).catch((err) => {
    sendJson(res, 500, { ok: false, error: String(err && err.message ? err.message : err) });
  });
});

server.on("error", () => process.exit(1));
server.listen(FIXED_PORT > 0 ? FIXED_PORT : 0, "127.0.0.1", () => {
  const port = server.address() && typeof server.address() === "object" ? server.address().port : 0;
  const spec = piSpawnSpec();
  try {
    proc = ptyLib.spawn(spec.file, spec.args, {
      name: "xterm-256color",
      cols,
      rows,
      cwd: process.cwd(),
      env: ptyEnv(port),
    });
  } catch (err) {
    console.error("host-pty: could not start pi: " + (err && err.message ? err.message : String(err)));
    process.exit(1);
  }
  proc.onData((data) => broadcast({ type: "data", data: String(data) }));
  proc.onExit((ev) => {
    exited = true;
    broadcast({ type: "exit", code: ev && ev.exitCode != null ? ev.exitCode : null, signal: ev && ev.signal != null ? ev.signal : null });
    // Give SSE clients a moment to receive the exit event before this helper
    // leaves; the pi bridge exits with pi anyway.
    setTimeout(() => {
      for (const res of Array.from(clients)) {
        try { res.end(); } catch { /* ignore */ }
      }
      process.exit(0);
    }, 1500);
  });
});
