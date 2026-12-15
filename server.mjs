// pi-remote bridge: spawns `pi --mode rpc` and exposes it over HTTP + SSE.
// Zero dependencies. Token-protected: every request needs ?token=, a bearer,
// or the cookie planted by the unlock page. Loopback-only with PI_REMOTE_HOST.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFile, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir, networkInterfaces } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.PI_REMOTE_PORT || 8420);
const HOST = process.env.PI_REMOTE_HOST || "0.0.0.0";
const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), "web");
const REPLAY_BUFFER = 5000; // events kept for late/refreshing clients (enough to catch up a mid-stream reconnect)
const startedAt = Date.now(); // used by /version so clients can detect server restarts

// ---------- access control ----------
// This bridge drives an agent that runs arbitrary shell commands. Shared token,
// compared in constant time, generated once into ~/.pi/agent/pi-remote-token.
const TOKEN_FILE = join(
  process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"),
  "pi-remote-token",
);
const TOKEN = (() => {
  const fromEnv = (process.env.PI_REMOTE_TOKEN || "").trim();
  if (fromEnv) return fromEnv;
  try {
    const existing = readFileSync(TOKEN_FILE, "utf8").trim();
    if (existing) return existing;
  } catch { /* first run */ }
  const fresh = randomBytes(16).toString("hex");
  try {
    mkdirSync(dirname(TOKEN_FILE), { recursive: true });
    writeFileSync(TOKEN_FILE, fresh, { mode: 0o600 });
  } catch { /* read-only home */ }
  return fresh;
})();
const TOKEN_SOURCE = (process.env.PI_REMOTE_TOKEN || "").trim()
  ? "from PI_REMOTE_TOKEN"
  : `saved in ${TOKEN_FILE}`;

function tokenMatches(candidate) {
  if (!candidate) return false;
  const a = Buffer.from(candidate), b = Buffer.from(TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

function requestToken(req, url) {
  const q = url.searchParams.get("token");
  if (q) return q;
  const auth = String(req.headers.authorization || "");
  if (auth.startsWith("Bearer ")) return auth.slice(7);
  const m = /(?:^|;\s*)pi_remote=([^;]+)/.exec(String(req.headers.cookie || ""));
  return m ? decodeURIComponent(m[1]) : "";
}

const LOCK_PAGE = `<!doctype html><meta charset="utf-8"><title>pi-remote</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#15161a;color:#ddd;font:15px system-ui}
form{background:#1e2027;border:1px solid #33343d;border-radius:14px;padding:22px;width:min(92vw,380px)}
p{margin:0 0 14px;color:#9a9aa6;font-size:13px;line-height:1.45}
input{width:100%;box-sizing:border-box;padding:11px;border-radius:9px;border:1px solid #3a3a46;background:#12131a;color:#eee;font:inherit}
button{margin-top:10px;width:100%;padding:11px;border:0;border-radius:9px;background:#5b8def;color:#fff;font:inherit;font-weight:600}</style>
<form onsubmit="event.preventDefault();var v=this.t.value.trim();if(v.indexOf('token=')>-1)v=v.split('token=')[1].split('&')[0];location.href='/?token='+encodeURIComponent(v)">
<p><b>pi-remote is locked.</b><br>Paste the token printed in your terminal, or the whole URL you were handed.</p>
<input name="t" placeholder="token" autofocus autocapitalize="off" autocomplete="off" spellcheck="false">
<button>Unlock</button></form>`;

// ---------- spawn pi in RPC mode ----------
// Which session to open: PI_SESSION env var (absolute path or id) wins, then
// SESSION_FILE set by run.bat, then the newest session for this directory.
// Falls back to a new session if nothing exists yet.
function resolveSession() {
  // pi's TUI stores sessions under the directory it was launched from; this
  // server may be launched from elsewhere, so check all project session dirs.
  const base = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
  const dir = join(base, "sessions");
  // pi encodes the project dir as its absolute path with \ and / replaced by -,
  // wrapped in -- (e.g. C:\Windows\System32 -> --C--Windows-System32--)
  const wanted = process.env.PI_SESSION || process.env.SESSION_FILE || "";
  if (wanted) {
    if (existsSync(wanted)) return wanted;
    // match by session-id fragment across every project session dir
    const all = [];
    for (const d of safeReaddir(dir)) {
      for (const f of safeReaddir(join(dir, d))) {
        if (f.endsWith(".jsonl") && f.includes(wanted)) all.push(join(dir, d, f));
      }
    }
    if (all.length) return all.sort().pop();
  }
  // newest .jsonl across all project session dirs
  let newest = null, newestMtime = -1;
  for (const d of safeReaddir(dir)) {
    for (const f of safeReaddir(join(dir, d))) {
      if (!f.endsWith(".jsonl")) continue;
      const p = join(dir, d, f);
      try {
        const mt = statSync(p).mtimeMs;
        if (mt > newestMtime) { newestMtime = mt; newest = p; }
      } catch { /* ignore */ }
    }
  }
  return newest;
}

function safeReaddir(p) {
  try { return readdirSync(p); } catch { return []; }
}

const session = resolveSession();
const args = ["pi", "--mode", "rpc"];
if (session) args.push("--session", `"${session}"`);
console.log(session ? `opening session: ${session}` : "starting a new session");
const pi = spawn(args.join(" "), { shell: true, windowsHide: true });
pi.stdin.setDefaultEncoding("utf8");

let stdoutBuf = "";
const sseClients = new Set();
const replay = []; // ring of recent events/responses

function broadcast(line) {
  replay.push(line);
  if (replay.length > REPLAY_BUFFER) replay.shift();
  const msg = `data: ${line}\n\n`;
  for (const res of sseClients) res.write(msg);
}

pi.stdout.setEncoding("utf8");
pi.stdout.on("data", (chunk) => {
  stdoutBuf += chunk;
  let idx;
  while ((idx = stdoutBuf.indexOf("\n")) !== -1) {
    const line = stdoutBuf.slice(0, idx).trim();
    stdoutBuf = stdoutBuf.slice(idx + 1);
    if (line) broadcast(line);
  }
});

pi.stderr.setEncoding("utf8");
pi.stderr.on("data", (chunk) => process.stderr.write("[pi] " + chunk));
pi.on("exit", (code) => {
  console.log(`pi exited with code ${code}`);
  broadcast(JSON.stringify({ type: "pi_exit", code }));
  process.exit(code ?? 0);
});

function sendCmd(obj) {
  pi.stdin.write(JSON.stringify(obj) + "\n");
}

// ---------- HTTP server ----------
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  // Unlock: a valid ?token= on the UI route plants the cookie so the phone only
  // deals with the token once, and the page's own fetches stay untouched.
  if ((url.pathname === "/" || url.pathname === "/index.html") && tokenMatches(url.searchParams.get("token"))) {
    res.setHeader("Set-Cookie", `pi_remote=${TOKEN}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
  }
  if (!tokenMatches(requestToken(req, url))) {
    res.writeHead(401, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(LOCK_PAGE);
    return;
  }

  // SSE stream of pi's JSONL output (with replay of recent events).
  if (url.pathname === "/events") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write("retry: 2000\n\n");
    for (const line of replay) res.write(`data: ${line}\n\n`);
    sseClients.add(res);
    const ka = setInterval(() => { if (!res.writableEnded) res.write(": ping\n\n"); }, 15000);
    req.on("close", () => { sseClients.delete(res); clearInterval(ka); });
    return;
  }

  // Send a command to pi. Body: JSON record, same as rpc stdin.
  if (url.pathname === "/cmd" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    try {
      sendCmd(JSON.parse(body));
      res.writeHead(204);
      res.end();
    } catch (err) {
      res.writeHead(400, { "Content-Type": "text/plain" });
      res.end(String(err));
    }
    return;
  }

  // Static web UI.
  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    readFile(join(WEB_DIR, "index.html"), (err, html) => {
      if (err) {
        res.writeHead(500, { "Content-Type": "text/plain" });
        res.end(String(err));
      } else {
        res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-store" });
        res.end(html);
      }
    });
    return;
  }

  // Version endpoint: the UI polls this and reloads itself when the server
  // restarts or index.html changes — no need to restart the Android app.
  if (url.pathname === "/version") {
    let v = String(startedAt);
    try { v += "-" + statSync(join(WEB_DIR, "index.html")).mtimeMs; } catch { /* ignore */ }
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ version: v }));
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("not found");
});

function lanAddresses() {
  const out = [];
  for (const addrs of Object.values(networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === "IPv4" && !a.internal) out.push(a.address);
    }
  }
  return out;
}

server.listen(PORT, HOST, () => {
  console.log(`pi-remote: token  ${TOKEN}   (${TOKEN_SOURCE})`);
  const hosts = HOST === "0.0.0.0" ? lanAddresses() : [HOST];
  for (const ip of hosts) {
    console.log(`pi-remote: open   http://${ip}:${PORT}/?token=${TOKEN}`);
  }
  if (HOST === "0.0.0.0") {
    console.log(`pi-remote: LAN-exposed on :${PORT} - anyone holding the token can drive this agent`);
    console.log(`pi-remote: loopback only  ->  set PI_REMOTE_HOST=127.0.0.1`);
  }
});