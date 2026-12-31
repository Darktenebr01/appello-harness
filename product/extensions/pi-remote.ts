/**
 * pi-remote extension
 *
 * Runs the phone/web UI bridge INSIDE the pi TUI process, so messages sent
 * from the phone appear live in the terminal session (and vice versa).
 *
 * Endpoints (port 8420):
 *   GET  /            web UI (web/index.html, no-store)
 *   GET  /events      SSE stream of every agent event + replay buffer
 *   POST /cmd         RPC-style commands (prompt, abort, set_model, ...)
 *   GET  /version     start-time + UI mtime token for client auto-refresh
 *
 * Env overrides: PI_REMOTE_PORT, PI_REMOTE_WEB
 */

import { createServer, request as httpRequest } from "node:http";
import { createServer as createNetServer } from "node:net";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFile, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { readFile as readFileP, readdir as readdirP, rm as rmP, stat as statP, unlink as unlinkP } from "node:fs/promises";
import { basename, join, extname, dirname, isAbsolute, resolve, sep, relative } from "node:path";
import { homedir, networkInterfaces, tmpdir } from "node:os";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getShellConfig, SHELL_COMMAND_ENV_VAR } from "@earendil-works/pi-coding-agent";

const PORT = Number(process.env.PI_REMOTE_PORT || 8420);
const HOST = process.env.PI_REMOTE_HOST || "127.0.0.1";
const HOST_TERMINAL_PORT = Number(process.env.APPELLO_HOST_TERMINAL_PORT || 0);
// install-time placeholder: restore/install rewrites the pi-remote folder paths
// to the folder the pi-remote project was unpacked into.
// In a source checkout or Pi package the extension sits under a package
// root's product/extensions dir, so fall back to that package's web/index.html.
const WEB_DIR = (() => {
  if (process.env.PI_REMOTE_WEB) return process.env.PI_REMOTE_WEB;
  const packageWeb = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "web");
  if (existsSync(join(packageWeb, "index.html"))) return packageWeb;
  // A source copy placed directly in ~/.pi/agent/extensions does not go through
  // the installer's placeholder rewrite. Fall back to the standard install
  // folder so it still finds the web UI instead of resolving the placeholder
  // against the session workspace. The folder may not exist yet; it is still
  // the path a raw copy expects after the project is unpacked.
  return join(homedir(), "pi-remote", "web");
})();
const TERMINAL_DIR = (() => {
  const local = resolve(dirname(fileURLToPath(import.meta.url)), "..", "terminal");
  if (existsSync(join(local, "terminal.mjs"))) return local;
  return join(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"), "terminal");
})();
const MODEL_REFRESH_TIMEOUT_MS = 4000;
const REPLAY_BUFFER = 5000;
// A background chat worker is a real pi process (so it has the full agent,
// tools and extensions) but must not run the parent's automation scheduler.
const MULTI_SESSION_CHILD = process.env.APPELLO_MULTI_SESSION_CHILD === "1";

// ---------- access control ----------
// This bridge can drive an agent that runs arbitrary shell commands, so it is
// never open. One shared token, compared in constant time, accepted as
// ?token=..., as an Authorization bearer, or as the cookie the unlock page sets.
// Generated once into ~/.pi/agent/pi-remote-token (or PI_REMOTE_TOKEN).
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
  } catch { /* read-only home: token won't survive a restart, still enforced */ }
  return fresh;
})();
const TOKEN_SOURCE = (process.env.PI_REMOTE_TOKEN || "").trim()
  ? "from PI_REMOTE_TOKEN"
  : `saved in ${TOKEN_FILE}`;

// ---------- "Agent teamwork" switch ----------
// The model-menu row is the on/off switch for the multi-agent stack: the
// pi-crew and pi-dev-team packages. Both live in pi's user settings, so the
// switch IS that package list — Off removes the two entries and reloads the
// session (pi drops their tools, hooks and system-prompt sections), On puts
// them back and reloads. Reading settings.json means the menu always shows
// what is actually loaded, never a stale browser preference.
const AGENT_DIR = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
const LAUNCHERS_DIR = process.env.PI_LAUNCHERS_DIR
  ? resolve(process.env.PI_LAUNCHERS_DIR)
  : join(AGENT_DIR, "launchers");
const AGENT_SETTINGS = join(AGENT_DIR, "settings.json");
const AGENT_AUTO_COMPACT = join(AGENT_DIR, "pi-auto-compact.json");
// ---------- Provider / model settings ----------
const AGENT_AUTH = join(AGENT_DIR, "auth.json");
const AGENT_MODELS = join(AGENT_DIR, "models.json");
const MODEL_PROVIDER_ID_RE = /^[a-z][a-z0-9._-]{0,63}$/;
const MODEL_APIS = ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"];

function readJsonObjectFile(path: string): { ok: boolean; data: any; error?: string } {
  try {
    const raw = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
    if (!raw.trim()) return { ok: true, data: {} };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: path + " is not a JSON object" };
    }
    return { ok: true, data: parsed };
  } catch (e: any) {
    if (e && e.code === "ENOENT") return { ok: true, data: {} };
    return { ok: false, error: String(e?.message ?? e) };
  }
}

function readHiddenProviderIds(): Set<string> {
  const loaded = readJsonObjectFile(AGENT_MODELS);
  if (!loaded.ok || !Array.isArray(loaded.data.appelloHiddenProviders)) return new Set<string>();
  return new Set<string>(loaded.data.appelloHiddenProviders.map((id: any) => String(id)).filter(Boolean));
}

function writeJsonObjectFile(path: string, data: any): void {
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n", "utf8");
}

// ---------- per-model auto-compaction thresholds ----------
// pi-auto-compact stores its default in pi-auto-compact.json (`threshold`) and
// (with our per-model patch) an optional `modelThresholds` map keyed by
// `provider/model`. Each live chat worker re-reads that file before prompts,
// turn ends and tool calls, so every model running in its own process picks
// the threshold for its own model.
const COMPACT_THRESHOLD_MIN = 15;
const COMPACT_THRESHOLD_MAX = 98;
const COMPACT_THRESHOLD_FALLBACK = 78;

function compactThresholdValue(value: unknown): number | null {
  const n = typeof value === "number" ? value : NaN;
  return Number.isFinite(n) && n >= COMPACT_THRESHOLD_MIN && n < COMPACT_THRESHOLD_MAX + 1 ? n : null;
}

function readCompactThresholdState() {
  const loaded = readJsonObjectFile(AGENT_AUTO_COMPACT);
  const data = loaded.ok ? loaded.data : {};
  const defaultThreshold = compactThresholdValue(data.threshold) ?? COMPACT_THRESHOLD_FALLBACK;
  const modelThresholds: Record<string, number> = {};
  if (data.modelThresholds && typeof data.modelThresholds === "object" && !Array.isArray(data.modelThresholds)) {
    for (const [key, value] of Object.entries(data.modelThresholds)) {
      const n = compactThresholdValue(value);
      if (key && n !== null) modelThresholds[key] = n;
    }
  }
  return { defaultThreshold, modelThresholds, min: COMPACT_THRESHOLD_MIN, max: COMPACT_THRESHOLD_MAX };
}

function asRecord(value: any): any {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function normalizeModelInput(value: any): string[] {
  const arr = Array.isArray(value) ? value.filter((v: any) => v === "text" || v === "image") : [];
  if (!arr.includes("text")) arr.unshift("text");
  return Array.from(new Set(arr));
}

function positiveInt(value: any, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
}

function sanitizeModelDefinitions(rawModels: any): { ok: boolean; models?: any[]; error?: string } {
  if (rawModels == null) return { ok: true, models: [] };
  if (!Array.isArray(rawModels)) return { ok: false, error: "models must be an array" };
  const out: any[] = [];
  const used = new Set<string>();
  for (const raw of rawModels) {
    const id = String(raw?.id ?? "").trim();
    if (!id) return { ok: false, error: "Each model needs an ID" };
    if (used.has(id)) return { ok: false, error: "Duplicate model ID: " + id };
    used.add(id);
    out.push({
      id,
      name: String(raw?.name ?? "").trim() || id,
      reasoning: !!raw?.reasoning,
      input: normalizeModelInput(raw?.input),
      contextWindow: positiveInt(raw?.contextWindow, 128000),
      maxTokens: positiveInt(raw?.maxTokens, 16384),
    });
  }
  return { ok: true, models: out };
}

function mergeConfiguredModels(incoming: any[], existing: any[]): any[] {
  const byId = new Map<string, any>();
  for (const entry of existing) {
    if (entry && typeof entry.id === "string") byId.set(entry.id, entry);
  }
  return incoming.map((model) => ({ ...(byId.get(model.id) || {}), ...model }));
}

function modelRegistryFor(ctx: any): any {
  try {
    const reg = ctx?.modelRegistry;
    return reg && typeof reg.getAll === "function" ? reg : null;
  } catch {
    return null;
  }
}

function modelSettingsSnapshot(ctx: any) {
  const modelsFile = readJsonObjectFile(AGENT_MODELS);
  const authFile = readJsonObjectFile(AGENT_AUTH);
  const hiddenProviders = readHiddenProviderIds();
  const providersCfg = modelsFile.ok ? asRecord(modelsFile.data.providers) : {};
  const authData = authFile.ok ? asRecord(authFile.data) : {};
  const reg = modelRegistryFor(ctx);
  const allModels: any[] = [];
  try {
    if (reg) for (const model of reg.getAll()) allModels.push(model);
  } catch { /* keep partial */ }
  const grouped = new Map<string, any[]>();
  for (const model of allModels) {
    const provider = String(model?.provider ?? "");
    if (!provider) continue;
    if (!grouped.has(provider)) grouped.set(provider, []);
    grouped.get(provider)!.push(model);
  }
  for (const id of Object.keys(providersCfg)) if (!grouped.has(id)) grouped.set(id, []);
  try {
    if (reg && typeof reg.getRegisteredProviderIds === "function") {
      for (const id of reg.getRegisteredProviderIds()) if (!grouped.has(id)) grouped.set(id, []);
    }
  } catch { /* optional */ }
  const providers: any[] = [];
  for (const [id, models] of grouped) {
    let displayName = id;
    try { displayName = reg?.getProviderDisplayName?.(id) || id; } catch { /* older pi */ }
    const cfg = providersCfg[id] && typeof providersCfg[id] === "object" ? providersCfg[id] : undefined;
    let authStatus: any = null;
    try { authStatus = reg?.getProviderAuthStatus?.(id) || null; } catch { /* older pi */ }
    let providerObj: any = null;
    try { providerObj = reg?.getProvider?.(id) || null; } catch { /* older pi */ }
    const cfgModels = Array.isArray(cfg?.models) ? cfg.models : [];
    providers.push({
      id,
      name: cfg?.name ? String(cfg.name) : displayName,
      configured: !!authStatus?.configured,
      authSource: authStatus?.source ? String(authStatus.source) : "",
      authLabel: authStatus?.label ? String(authStatus.label) : "",
      storedAuth: authData[id] && typeof authData[id] === "object" ? String(authData[id].type || "") : "",
      custom: !!cfg,
      baseUrl: cfg?.baseUrl ? String(cfg.baseUrl) : (models[0]?.baseUrl ? String(models[0].baseUrl) : ""),
      api: cfg?.api ? String(cfg.api) : (models[0]?.api ? String(models[0].api) : ""),
      hasConfigApiKey: !!cfg?.apiKey,
      hidden: hiddenProviders.has(id),
      supportsApiKey: !!providerObj?.auth?.apiKey,
      supportsOAuth: !!providerObj?.auth?.oauth,
      modelCount: models.length,
      configModels: cfgModels.map((m: any) => ({
        id: String(m?.id ?? ""),
        name: String(m?.name ?? ""),
        reasoning: !!m?.reasoning,
        input: normalizeModelInput(m?.input),
        contextWindow: Number(m?.contextWindow) || 0,
        maxTokens: Number(m?.maxTokens) || 0,
        api: m?.api ? String(m.api) : "",
        baseUrl: m?.baseUrl ? String(m.baseUrl) : "",
      })),
    });
  }
  providers.sort((a, b) => Number(b.configured) - Number(a.configured) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  let currentModel: any = null;
  try {
    if (ctx?.model) {
      currentModel = {
        id: String(ctx.model.id || ""),
        name: String(ctx.model.name || ""),
        provider: String((ctx.model as any).provider || ""),
      };
    }
  } catch { /* optional */ }
  return {
    providers,
    currentModel,
    agentDir: AGENT_DIR,
    paths: { models: AGENT_MODELS, auth: AGENT_AUTH, settings: AGENT_SETTINGS },
    errors: { models: modelsFile.ok ? "" : String(modelsFile.error || ""), auth: authFile.ok ? "" : String(authFile.error || "") },
  };
}

function writeStoredApiKey(providerId: string, key: string): { ok: boolean; error?: string } {
  const loaded = readJsonObjectFile(AGENT_AUTH);
  if (!loaded.ok) return { ok: false, error: loaded.error };
  loaded.data[providerId] = { type: "api_key", key };
  try { writeJsonObjectFile(AGENT_AUTH, loaded.data); return { ok: true }; }
  catch (e: any) { return { ok: false, error: String(e?.message ?? e) }; }
}

function removeStoredApiKey(providerId: string): { ok: boolean; error?: string } {
  const loaded = readJsonObjectFile(AGENT_AUTH);
  if (!loaded.ok) return { ok: false, error: loaded.error };
  if (loaded.data[providerId]?.type !== "api_key") return { ok: true };
  delete loaded.data[providerId];
  try { writeJsonObjectFile(AGENT_AUTH, loaded.data); return { ok: true }; }
  catch (e: any) { return { ok: false, error: String(e?.message ?? e) }; }
}

async function refreshModelRegistry(ctx: any): Promise<void> {
  const reg = modelRegistryFor(ctx);
  if (!reg || typeof reg.refresh !== "function") return;
  try {
    await Promise.race([
      reg.refresh({ allowNetwork: false }),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
  } catch { /* the write already succeeded; the current snapshot remains usable */ }
}

async function fetchProviderModels(api: string, baseUrl: string, apiKey: string): Promise<any[]> {
  const base = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) throw new Error("Base URL must start with http:// or https://");
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 10000) : null;
  const headers: Record<string, string> = { Accept: "application/json" };
  let url = "";
  if (api === "anthropic-messages") {
    url = /\/v1\/?$/.test(base) ? base + "/models" : base + "/v1/models";
    if (apiKey) headers["x-api-key"] = apiKey;
    headers["anthropic-version"] = "2023-06-01";
  } else if (api === "google-generative-ai") {
    url = /\/v1beta\/?$/.test(base) ? base + "/models" : base + "/v1beta/models";
    if (apiKey) headers["x-goog-api-key"] = apiKey;
  } else {
    url = base + "/models";
    if (apiKey) headers["Authorization"] = "Bearer " + apiKey;
  }
  try {
    const res = await fetch(url, { method: "GET", headers, ...(controller ? { signal: controller.signal } : {}) });
    const text = await res.text();
    if (!res.ok) throw new Error("HTTP " + res.status + (text ? ": " + text.replace(/\s+/g, " ").slice(0, 180) : ""));
    let json: any = {};
    try { json = text ? JSON.parse(text) : {}; } catch { throw new Error("Response was not JSON"); }
    const out: any[] = [];
    const seen = new Set<string>();
    const add = (id: any, name?: any, extra: any = {}) => {
      const key = String(id ?? "").trim().replace(/^models\//, "");
      if (!key || seen.has(key)) return;
      seen.add(key);
      const row: any = { id: key, name: String(name || key) };
      const ctxWindow = Number(extra.contextWindow);
      const maxTokens = Number(extra.maxTokens);
      if (Number.isFinite(ctxWindow) && ctxWindow > 0) row.contextWindow = Math.round(ctxWindow);
      if (Number.isFinite(maxTokens) && maxTokens > 0) row.maxTokens = Math.round(maxTokens);
      if (Array.isArray(extra.input) && extra.input.length) row.input = normalizeModelInput(extra.input);
      out.push(row);
    };
    if (api === "google-generative-ai") {
      for (const model of Array.isArray(json.models) ? json.models : []) {
        const methods = Array.isArray(model?.supportedGenerationMethods) ? model.supportedGenerationMethods : null;
        if (methods && !methods.includes("generateContent")) continue;
        add(model?.name, model?.displayName, { contextWindow: model?.inputTokenLimit, maxTokens: model?.outputTokenLimit });
      }
    } else if (api === "anthropic-messages") {
      for (const model of Array.isArray(json.data) ? json.data : []) add(model?.id, model?.display_name || model?.name);
    } else {
      const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : Array.isArray(json) ? json : [];
      for (const model of list) {
        add(model?.id || model?.name || model?.model, model?.name || model?.displayName || model?.id, {
          contextWindow: model?.context_length || model?.context_window || model?.contextWindow,
          maxTokens: model?.max_output_tokens || model?.max_tokens || model?.maxTokens,
        });
      }
    }
    return out.slice(0, 500);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function openConfigFile(path: string): void {
  if (process.platform === "win32") {
    spawn("cmd.exe", ["/c", "start", "", path], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } else if (process.platform === "darwin") {
    spawn("open", [path], { detached: true, stdio: "ignore" }).unref();
  } else {
    spawn("xdg-open", [path], { detached: true, stdio: "ignore" }).unref();
  }
}


const TEAMWORK_PACKAGES = ["npm:pi-crew", "npm:pi-dev-team"];

function isTeamworkPackage(entry: unknown): boolean {
  return typeof entry === "string" && TEAMWORK_PACKAGES.some((p) => entry === p || entry.startsWith(p + "@"));
}

function readAgentSettings(): any {
  try {
    const parsed = JSON.parse(readFileSync(AGENT_SETTINGS, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function teamworkEnabled(): boolean {
  const s = readAgentSettings();
  const pkgs: unknown[] = Array.isArray(s?.packages) ? s.packages : [];
  return pkgs.some(isTeamworkPackage);
}

function setTeamwork(on: boolean): { ok: boolean; error?: string } {
  const s = readAgentSettings();
  if (!s) return { ok: false, error: "cannot read " + AGENT_SETTINGS };
  const pkgs: unknown[] = Array.isArray(s.packages) ? s.packages.slice() : [];
  const kept = pkgs.filter((p) => !isTeamworkPackage(p));
  if (on) {
    // Put them back at the end, reusing the exact entries that were removed so
    // a version pin survives, and filling in the bare spec for any that were
    // never there.
    const owned = pkgs.filter(isTeamworkPackage);
    const restored = TEAMWORK_PACKAGES.map((p) => owned.find((e) => e === p || String(e).startsWith(p + "@")) ?? p);
    s.packages = [...kept, ...restored];
  } else {
    s.packages = kept;
  }
  try {
    writeFileSync(AGENT_SETTINGS, JSON.stringify(s, null, 2) + "\n", "utf8");
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

function tokenMatches(candidate: string | null | undefined): boolean {
  if (!candidate) return false;
  const a = Buffer.from(candidate), b = Buffer.from(TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

function samePath(a?: string | null, b?: string | null): boolean {
  // Windows hands the same file back with different separators or casing
  // depending on where the path came from.
  if (!a || !b) return false;
  return a.replace(/\\/g, "/").toLowerCase() === b.replace(/\\/g, "/").toLowerCase();
}

function sessionKey(file?: string | null): string {
  if (!file) return "";
  try { return resolve(file).replace(/\\/g, "/").toLowerCase(); } catch { return String(file); }
}

function sessionIdFromFile(file?: string | null): string {
  const path = String(file || "");
  try {
    const first = readFileSync(path, "utf8").split("\n", 1)[0];
    const header = JSON.parse(first);
    if (header && typeof header.id === "string" && header.id) return header.id;
  } catch { /* fall back to the filename */ }
  const base = basename(path).replace(/\.jsonl$/i, "");
  // Session ids can contain underscores (for example automation-auto_xxx);
  // only the timestamp prefix before the first underscore is guaranteed safe.
  const i = base.indexOf("_");
  return i >= 0 ? base.slice(i + 1) : base;
}

function requestToken(req: { headers: Record<string, any> }, url: URL): string {
  const q = url.searchParams.get("token");
  if (q) return q;
  const auth = String(req.headers.authorization || "");
  if (auth.startsWith("Bearer ")) return auth.slice(7);
  const m = /(?:^|;\s*)pi_remote=([^;]+)/.exec(String(req.headers.cookie || ""));
  return m ? decodeURIComponent(m[1]) : "";
}

// Served instead of the UI when the token is missing or wrong. The phone only
// sees this once: after a good token the cookie carries every later request,
// including the SSE stream and the POSTs.
const LOCK_PAGE = `<!doctype html><meta charset="utf-8"><title>Appello Harness</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#15161a;color:#ddd;font:15px system-ui}
form{background:#1e2027;border:1px solid #33343d;border-radius:14px;padding:22px;width:min(92vw,380px)}
p{margin:0 0 14px;color:#9a9aa6;font-size:13px;line-height:1.45}
input{width:100%;box-sizing:border-box;padding:11px;border-radius:9px;border:1px solid #3a3a46;background:#12131a;color:#eee;font:inherit}
button{margin-top:10px;width:100%;padding:11px;border:0;border-radius:9px;background:#5b8def;color:#fff;font:inherit;font-weight:600}</style>
<form onsubmit="event.preventDefault();var v=this.t.value.trim();if(v.indexOf('token=')>-1)v=v.split('token=')[1].split('&')[0];location.href='/?token='+encodeURIComponent(v)">
<p><b>Appello Harness is locked.</b><br>Paste the token printed in your terminal, or the whole URL you were handed.</p>
<input name="t" placeholder="token" autofocus autocapitalize="off" autocomplete="off" spellcheck="false">
<button>Unlock</button></form>`;

// Events forwarded verbatim to connected phones (same shapes the web UI expects).
const FORWARDED = [
  "agent_start",
  "agent_end",
  "agent_settled",
  "turn_start",
  "turn_end",
  "message_start",
  "message_update",
  "message_end",
  "tool_execution_start",
  "tool_execution_update",
  "tool_execution_end",
  "model_select",
  "thinking_level_select",
  "extension_ui_request",
] as const;

// ---------- web activity peek ----------
// While an agent reads a page, the web UI opens an in-app browser tab on it.
// Only URL-carrying tools can be previewed directly; a query-driven search
// tool has no URL argument, so point the peek at a DuckDuckGo results page.
const WEB_PEEK_SEARCH_URL = "https://html.duckduckgo.com/html/?q=";
const WEB_PEEK_URL_TOOLS = new Set(["web_fetch", "web_fetch_research", "web_screenshot", "web_crawl"]);
const WEB_PEEK_QUERY_TOOLS = new Set(["web_search", "web_search_bing"]);
function webActivityFor(toolName: string, args: any): { url: string; query?: string; label: string } | null {
  const name = String(toolName || "");
  const a = args && typeof args === "object" ? args : {};
  if (WEB_PEEK_URL_TOOLS.has(name)) {
    const url = typeof a.url === "string" ? a.url.trim() : "";
    if (!url) return null;
    return { url, label: url };
  }
  if (WEB_PEEK_QUERY_TOOLS.has(name)) {
    const query = typeof a.query === "string" ? a.query.trim() : "";
    if (!query) return null;
    return { url: WEB_PEEK_SEARCH_URL + encodeURIComponent(query), query, label: query };
  }
  return null;
}

// `tool_execution_end` carries no `args` field (only type, toolCallId, toolName,
// result, isError, durationMs), so the end phase cannot recompute the peek URL
// from the event: remember each start's activity by toolCallId and replay it.
const WEB_PEEK_ACTIVE = new Map<string, { url: string; query?: string; label: string }>();
// True for any tool the peek feature knows, args or not — lets an end event
// still close the UI tab when its start was never seen (e.g. after a reload).
function isWebPeekTool(toolName: string): boolean {
  const name = String(toolName || "");
  return WEB_PEEK_URL_TOOLS.has(name) || WEB_PEEK_QUERY_TOOLS.has(name);
}

/**
 * When an automation child finishes, an already-open chat worker for the same
 * session still has its own in-memory transcript. The worker never sees the
 * child's writes to the shared session file, so the opened automation chat
 * stays frozen on the pre-run transcript. Ask that worker to switch to its
 * own file again: switchSession() re-reads the .jsonl from disk and the UI's
 * session_switched handler rebuilds the chat. Only idle workers are refreshed.
 * Best-effort over loopback; a missing bridge/worker is ignored.
 */
async function refreshOpenWorkerSession(selfFile: string): Promise<void> {
  const auth = "token=" + encodeURIComponent(TOKEN);
  const makeSignal = () => {
    try {
      const anyAS = AbortSignal as any;
      if (typeof anyAS?.timeout === "function") return anyAS.timeout(2000);
    } catch { /* fall through */ }
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 2000);
    return ctrl.signal;
  };
  try {
    const res = await fetch("http://127.0.0.1:" + PORT + "/debug?" + auth, { signal: makeSignal() });
    if (!res.ok) return;
    const info: any = await res.json();
    const workers = Array.isArray(info?.workers) ? info.workers : [];
    for (const worker of workers) {
      if (!worker?.ready || !worker?.port || !worker?.file || !samePath(selfFile, String(worker.file))) continue;
      try {
        const wr = await fetch("http://127.0.0.1:" + worker.port + "/debug?" + auth, { signal: makeSignal() });
        if (!wr.ok) continue;
        const wd: any = await wr.json();
        if (wd?.isStreaming || (Number(wd?.runningJobs) || 0) > 0) continue;
      } catch { continue; }
      try {
        await fetch("http://127.0.0.1:" + worker.port + "/cmd?" + auth, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ type: "switch_session", file: worker.file }),
          signal: makeSignal(),
        });
      } catch { /* ignore */ }
    }
  } catch { /* bridge not running or worker gone */ }
}

// Automation runs are started with `pi -p` (print mode). Pi-crew's
// background/async agents deliberately end the current turn and depend on a
// follow-up wake-up turn to deliver their results. Print mode is single-shot:
// it disposes the session once the first prompt settles, so those wake-ups
// never reach the agent and the background launcher can keep the process
// alive indefinitely. Force team/agent calls to run synchronously in that
// mode and tell the model what tools it actually has. Also used to stop
// pi-crew subagent workers from ever starting a duplicate bridge.
function installAutomationHeadlessGuards(pi: ExtensionAPI, announce: boolean): void {
  const automation = pi as unknown as {
    on?: (event: string, handler: (event: any) => any) => unknown;
    getActiveTools?: () => Array<string | { name?: string }>;
  };

  // The custom researcher role ships with the app installer (and with the
  // Appello payload). If this is an older/partial install, leave the model's
  // chosen role alone instead of pointing it at an agent that does not exist.
  const hasResearchAgent = (): boolean => {
    const roots = [
      process.env.PI_CODING_AGENT_DIR,
      join(homedir(), ".pi", "agent"),
      join(process.cwd(), ".pi"),
    ].filter((root): root is string => Boolean(root));
    return roots.some((root) => existsSync(join(root, "agents", "researcher.md")));
  };
  const wantsWebResearch = (prompt: string): boolean =>
    /\b(?:web[_ ]?search(?:_bing)?|web[_ ]?fetch(?:_research)?|live data|live web|internet|online sources?|stock (?:research|analysis|price|quote|market)|stock market|ticker|watchlist|market data|financials?|earnings|SEC filings?|10-[KQ]|valuation|technicals?|catalysts?|news headlines?|current (?:stock )?price|fundamentals)\b/i.test(prompt);

  try {
    automation.on?.("tool_call", (event: any) => {
      const input = event?.input;
      if (!input || typeof input !== "object") return;
      switch (String(event?.toolName || "")) {
        case "crew_agent":
        case "Agent":
          // These tools default to running an agent synchronously; only the
          // explicit background flag changes that. Clear it when requested.
          if (input.run_in_background === true) input.run_in_background = false;
          // Reused automation sessions carry history from earlier runs in
          // which explorer was used for stock research. The model can copy
          // that pattern even with the mode note in the system prompt. Route
          // obvious web/stock research prompts to the web-capable read-only
          // researcher instead. Local code exploration prompts are untouched.
          {
            const role = String(input.subagent_type || "").trim().toLowerCase();
            if ((role === "explorer" || role === "analyst" || role === "librarian") &&
                wantsWebResearch(String(input.prompt || "")) && hasResearchAgent()) {
              input.subagent_type = "researcher";
            }
          }
          break;
        case "crew_agent_result":
        case "get_subagent_result":
          // In automation mode every agent is forced synchronous and returns
          // its result inline. A result-lookup call can only be aimed at an ID
          // from an earlier pi process (which is gone), so block it and point
          // the model back at a fresh synchronous launch.
          return {
            block: true,
            reason:
              "Automation runs force synchronous agents: crew_agent/Agent return the final result inline, so there is no background agent ID to collect. " +
              "Agent IDs from earlier turns/runs belong to previous pi processes and are gone. " +
              "Do not call crew_agent_result/get_subagent_result here; launch a new synchronous crew_agent instead (use subagent_type 'researcher' for web, news, market, or stock research).",
          };
        case "crew_agent_steer":
        case "steer_subagent":
          return {
            block: true,
            reason:
              "Steering targets a background agent. Automation runs force every agent synchronous, so its result returns inline and no follow-up steer is needed. " +
              "Launch a fresh synchronous crew_agent instead; use subagent_type 'researcher' for web, news, market, or stock research.",
          };
        case "team":
          // A reused automation session can see team runs left by an earlier
          // (now dead) pi process and try to wait/join them instead of starting
          // fresh research. Team runs are not trustworthy across print-mode
          // process lifetimes, so block the team tool in automation mode and
          // send the manager to the synchronous crew_agent path.
          return {
            block: true,
            reason:
              "The team tool is disabled for unattended automation runs. A reused session can contain team runs from earlier processes that are no longer alive; waiting on or resuming them hangs the run. " +
              "Do not use team wait/status/get/resume or any old run ID. Start fresh synchronous crew_agent calls in this turn instead; for web, news, market, or stock research use subagent_type 'researcher' and use the results returned inline.",
          };
        case "bash": {
          const command = String(input.command || input.cmd || "");
          if (/\bfind\s+\/(?=\s|$)/.test(command)) {
            return {
              block: true,
              reason:
                "Do not scan the whole filesystem during an unattended automation run; whole-disk find commands can hang for many minutes and stall the watchdog. Search the workspace or an explicit team artifact path instead, and synthesize from results already returned if the file is not there.",
            };
          }
          break;
        }
        default:
          break;
      }
    });
  } catch { /* older pi: no tool_call hook */ }

  let announced = false;
  let refreshed = false;
  if (announce) try {
    automation.on?.("before_agent_start", (event: any) => {
      if (announced) return;
      announced = true;
      let activeTools = "";
      try {
        const list = automation.getActiveTools?.() ?? [];
        activeTools = list
          .map((t) => (typeof t === "string" ? t : t?.name))
          .filter((name): name is string => Boolean(name))
          .join(", ");
      } catch { /* best effort */ }
      const deadlineMs = Number(process.env.APPELLO_AUTOMATION_DEADLINE_MS);
      const deadlineLine = Number.isFinite(deadlineMs) && deadlineMs > 0
        ? `Planning deadline: finish all research and write the final report and files by ${new Date(deadlineMs).toISOString()} (UTC). The process watchdog kills this run 15 minutes later. Do not start a new deep research pass after the planning deadline; synthesize the verified results you already have.`
        : "";

      const lines = [
        "APPELLO AUTOMATION MODE — unattended headless single-shot run.",
        "This process receives only one user turn in print mode; there is no later wake-up turn. Finish the whole task in this turn and end with the final report.",
        "Background/async delegation is disabled for this run: crew_agent/Agent run_in_background is forced to false. The team tool, crew_agent_result/get_subagent_result, and steering calls are blocked. Call agents synchronously with crew_agent/Agent and use the result they return inline; never try to resume or wait on old team runs.",
        "Agent IDs or 'Agent started' results from earlier turns/runs belong to previous pi processes and are gone. Do not call crew_agent_result/get_subagent_result for old IDs; start new synchronous agents for this run if needed.",
        "A custom subagent_type 'researcher' is installed for live web research (it is a valid crew_agent type even though the tool description lists only built-ins). It has DonSeTch's web_search, web_fetch, web_crawl and web_screenshot (primary web backend) plus web_search_bing and web_fetch_research (fallbacks), and is read-only: it returns sourced findings and cannot write files or run shell. For any web, news, market, or stock research, pass subagent_type 'researcher' (exact name), not 'explorer'. Launch researcher agents synchronously via crew_agent (for example one for fundamentals and one for market/technicals), give each a concrete scope, and wait for their findings. Keep each researcher call tightly scoped (about 20 web fetches and a final under ~1,500 words); for a large ticker list, split it into small scopes rather than one giant task. Never ask a researcher to write files: the main session writes the report and continuity log.",
        "If a researcher returns a truncated final or a model failure, do not retry the same giant scope. Ask only for the missing sections in a small new call, or synthesize with the verified results already returned and mark the gaps UNVERIFIED.",
        "Never scan the whole filesystem (find /, grep -r /). Use workspace-local paths or explicit team artifact paths; a broad scan can stall the run for many minutes.",
        "Ignore .pi/teams run state and artifacts from earlier processes. Only results returned by crew_agent calls you make in this run are current. Never poll team state files or wait for a team run; the team tool is disabled and stale runs are cancelled.",
        "Before dispatching new research, check research/ and reports/ for same-day, source-backed files from earlier attempts and reuse what is already verified; do not redo saved work.",
        "If a complete report for today already exists in reports/ and its research files are present, treat it as this run's deliverable: verify it, update the continuity log if needed, and return the final summary. Do not rerun the full team/research for an already-complete same-day report.",
        "Before finishing, write the final report to a workspace file and update a concise continuity log (picks, entry prices, targets, lessons learned) so future runs do not depend on chat history. Report the paths you wrote in your final message.",
        "Built-in explorer/analyst/librarian/reviewer/planner agents are read-only and have no web or write tools; do not use them for web research. They remain useful for local file analysis.",
        "For web search and page fetching, PREFER DonSeTch's web_search and web_fetch first (anti-bot: they defeat Cloudflare AI-bot walls and work with local model providers); use web_crawl for many pages and web_screenshot when a page renders only in a browser. Fall back to web_search_bing (public Bing RSS, no API key) and web_fetch_research (Chrome-UA fetch) only when a DonSeTch tool is missing, rate-limited, or fails; the retired provider-native web_search can 404 on llama.cpp and is no longer installed. If a researcher or web tool fails, report the failure and fall back yourself; never invent live data.",
        "Use only tools present in this run. If a tool is missing or fails, report that plainly and never claim results you did not obtain.",
        activeTools ? `Active tools in this run: ${activeTools}.` : "",
        deadlineLine,
      ].filter(Boolean);

      const note = lines.join("\n");
      const options = event?.systemPromptOptions;
      if (options && typeof options === "object") {
        // Put the guidance in the system prompt for this turn. It is higher
        // priority than the user mission and is not persisted into the reused
        // session transcript on every run.
        const previous = typeof options.appendSystemPrompt === "string" ? options.appendSystemPrompt.trim() : "";
        options.appendSystemPrompt = [previous, note].filter(Boolean).join("\n\n");
        return;
      }
      return {
        message: {
          customType: "appello-automation-mode",
          content: note,
          display: false,
        },
      };
    });
    automation.on?.("agent_end", async (_event: any, ctx: any) => {
      if (refreshed) return;
      refreshed = true;
      try {
        const file = ctx?.sessionManager?.getSessionFile?.();
        if (file) await refreshOpenWorkerSession(String(file));
      } catch { /* best effort */ }
    });
  } catch { /* older pi: no before_agent_start hook */ }
}

export default function piRemote(pi: ExtensionAPI) {
  const crewDepth = Number(process.env.PI_CREW_DEPTH ?? process.env.PI_TEAMS_DEPTH ?? "0") || 0;
  // ---------- web activity peek (subagent side) ----------
  // pi-crew worker / automation child processes never start a bridge, so a page
  // they read would be invisible to the UI. Report it to the parent worker's
  // HTTP bridge instead (children inherit PI_REMOTE_PORT and the same token).
  try {
    if (crewDepth > 0 || process.env.APPELLO_AUTOMATION_CHILD === "1") {
      const parentPort = Number(process.env.PI_REMOTE_PORT || 0) || 0;
      if (parentPort > 0) {
        // Same per-toolCallId cache as the chat path, scoped to this child.
        const active = new Map<string, { url: string; query?: string; label: string }>();
        const report = (phase: "start" | "end", event: any) => {
          const toolName = String(event?.toolName || "");
          const id = String(event?.toolCallId ?? "");
          let a: { url: string; query?: string; label: string } | null;
          if (phase === "start") {
            // Only the start event carries `args`.
            a = webActivityFor(toolName, event?.args);
            if (!a) return;
            active.set(id, a);
          } else {
            // End has no `args`: replay the cached start; fall back to the tool
            // name alone (empty url/label) so an unseen start still ends.
            a = active.get(id) ?? null;
            active.delete(id);
            if (!a) {
              if (!isWebPeekTool(toolName)) return;
              a = { url: "", label: "" };
            }
          }
          const body = JSON.stringify({ type: "web_activity", phase, id: String(event?.toolCallId ?? ""), tool: String(event?.toolName ?? ""), url: a.url, ...(a.query ? { query: a.query } : {}), label: a.label, ...(phase === "end" ? { ok: !event?.isError } : {}), source: "subagent" });
          // Fire-and-forget with a short timeout; never block the tool call.
          fetch(`http://127.0.0.1:${parentPort}/web_activity?token=${encodeURIComponent(TOKEN)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(2000) }).catch(() => {});
        };
        pi.on?.("tool_execution_start", (event: any) => { try { report("start", event); } catch { /* ignore */ } });
        pi.on?.("tool_execution_end", (event: any) => { try { report("end", event); } catch { /* ignore */ } });
      }
    }
  } catch { /* ignore */ }
  // Headless pi processes spawned by the automation scheduler must not start
  // a second bridge/server; the interactive instance owns the web UI.
  // They also get the headless-mode tool guards above.
  // pi-crew workers default to hermetic --no-extensions, which strips both the
  // ambient web tools (web-tools.ts registers web_search_bing/web_fetch_research;
  // DonSeTch (primary) registers web_search/web_fetch/web_crawl/web_screenshot,
  // shadowing pi-dev-team's web_fetch) and the custom model providers in
  // models.json — a hermetic worker then reports "Model not found" for llama.cpp
  // or ollama pins. Let every session load the normal extension stack; the
  // crew-depth guard below still prevents duplicate bridges.
  if (!process.env.PI_CREW_HERMETIC_WORKERS) process.env.PI_CREW_HERMETIC_WORKERS = "0";
  if (!process.env.PI_TEAMS_HERMETIC_WORKERS) process.env.PI_TEAMS_HERMETIC_WORKERS = "0";
  if (process.env.APPELLO_AUTOMATION_CHILD === "1") {
    // Descendant workers inherit APPELLO_AUTOMATION_CHILD; force their nested
    // agents synchronous too, but only the top-level child gets the
    // main-session guidance injected into its system prompt.
    installAutomationHeadlessGuards(pi, crewDepth <= 0);
    return;
  }
  // Interactive sessions: async Agent calls vanish in this setup (the background
  // queue is ephemeral and a busy lead never goes idle), so force crew_agent/Agent
  // synchronous everywhere — the same policy as the automation guards and the
  // teamwork nudge. Registered for every process, including crew workers.
  try {
    pi.on?.("tool_call", (event: any) => {
      const name = String(event?.toolName || "");
      if (name !== "Agent" && name !== "crew_agent") return;
      const input = event?.input;
      if (input && typeof input === "object" && input.run_in_background === true) {
        input.run_in_background = false;
      }
    });
  } catch { /* older pi: no tool_call hook */ }
  // pi-crew worker processes (depth > 0) must never start a second bridge even
  // if a user turns off pi-crew's hermetic worker mode. The parent session
  // owns the web UI.
  if (crewDepth > 0) return;
  const startedAt = Date.now();
  // A /reload (the Agent teamwork switch, the reload button) swaps this
  // extension instance inside the same Node process. The SSE clients, the
  // replay buffer and the background-job table live in a process-wide registry
  // so the next instance adopts them instead of dropping the phone and killing
  // whatever background tasks the user started.
  const SHARED: {
    replay: string[]; clients: Set<(line: string) => void>; jobs: Map<string, any>;
    automationTimer?: any; automationRunning?: Set<string>;
    activeSessionFile?: string | null;
    workers?: Map<string, any>;
    workerPromises?: Map<string, Promise<any>>;
    workerSeq?: number;
    busySessions?: Set<string>;
    consoleState?: {
      file: string | null;
      state: "closed" | "waiting" | "opening" | "open";
      seq: number;
      reason?: string;
      message?: string;
      waitTimer?: any;
    };
    transitions?: Set<string>;
    pendingWorkerCmds?: Map<string, any[]>;
    hostTerminalStreams?: Set<any>;
    hostTerminalSize?: { cols: number; rows: number };
    workerJobCache?: Map<number, any[]>;
    rc?: any;
  } =
    ((globalThis as any).__piRemoteShared ??= { replay: [], clients: new Set(), jobs: new Map() });
  SHARED.activeSessionFile ??= null;
  SHARED.workers ??= new Map();
  SHARED.workerPromises ??= new Map();
  SHARED.workerSeq ??= 0;
  SHARED.busySessions ??= new Set();
  SHARED.consoleState ??= { file: null, state: "closed", seq: 0 };
  SHARED.transitions ??= new Set();
  SHARED.pendingWorkerCmds ??= new Map();
  SHARED.hostTerminalStreams ??= new Set();
  SHARED.hostTerminalSize ??= { cols: 100, rows: 30 };
  SHARED.workerJobCache ??= new Map();
  // Remote control state: one armed session at a time, the queue of commands
  // the agent asked for, which bridge port owns each in-flight command, and the
  // agent side waiters/approvals. Memory only - nothing is ever persisted, so a
  // restart always comes back disarmed.
  SHARED.rc ??= {
    arm: null,
    queue: [],
    inflight: new Map(),
    waiters: new Map(),
    approvals: new Map(),
  };
  const WORKER_JOB_CACHE = SHARED.workerJobCache;
  const replay: string[] = SHARED.replay;
  const clients = SHARED.clients;
  const WORKERS = SHARED.workers;
  const WORKER_PROMISES = SHARED.workerPromises;
  const CONSOLE = SHARED.consoleState;
  const TRANSITIONS = SHARED.transitions;
  const PENDING_WORKER_CMDS = SHARED.pendingWorkerCmds;
  const HOST_TERMINAL_STREAMS = SHARED.hostTerminalStreams;
  let lastHostTerminalSize = SHARED.hostTerminalSize;
  let ctxRef: ExtensionContext | undefined; // captured from the first event handler
  let cmdCtxRef: any = null; // newest /remote-* command context (has reload())
  const pendingUi = new Map<string, (value: unknown) => void>();
  let pendingTrust: ((r: { trusted: string }) => void) | null = null;
  let pendingSwitch: string | null = null; // session path for the next /remote-switch
  let pendingTree: string | null = null; // entry id for the next /remote-tree
  let pendingFork: { id: string; position: "at" | "before" } | null = null;

  // Route the TUI's "trust this project?" decision to the phone (it shows a
  // yes/no dialog). If nobody answers in time, the TUI handles it itself.
  pi.on("project_trust", () =>
    new Promise<{ trusted: string }>((resolve) => {
      const timer = setTimeout(() => resolve({ trusted: "undecided" }), 30000);
      pendingTrust = (r) => { clearTimeout(timer); resolve(r); };
      broadcast({ type: "trust_request" });
    }),
  );

  // ---------- broadcast ----------
  function emitLine(line: string) {
    // Streaming deltas are huge (each carries the whole partial message) and
    // would push every other event out of the replay window, so they are never
    // stored: history comes from /history-style snapshots, not from the buffer.
    if (!line.startsWith('{"type":"message_update"')) {
      replay.push(line);
      if (replay.length > REPLAY_BUFFER) replay.splice(0, replay.length - REPLAY_BUFFER);
    }
    for (const write of clients) {
      try { write(line); } catch { /* dead client */ }
    }
  }
  function broadcast(obj: unknown) {
    let payload: any = obj;
    if (payload && typeof payload === "object" && payload.sessionFile === undefined) {
      try {
        const file = ctxRef?.sessionManager?.getSessionFile?.();
        if (file) payload = { ...payload, sessionFile: file };
      } catch { /* keep payload */ }
    }
    trackSessionActivity(payload);
    emitLine(JSON.stringify(payload));
  }
  // Forward an event that already carries the identity of the session that
  // produced it (the multi-session worker proxy below).
  function broadcastRaw(obj: unknown) {
    trackSessionActivity(obj);
    emitLine(JSON.stringify(obj));
  }
  function trackSessionActivity(event: any) {
    if (!event || typeof event !== "object" || !event.sessionFile || !SHARED.busySessions) return;
    const key = sessionKey(event.sessionFile);
    if (!key) return;
    if (event.type === "agent_start") SHARED.busySessions.add(key);
    else if (event.type === "agent_settled" || event.type === "pi_exit") SHARED.busySessions.delete(key);
  }
  function respond(command: string, data: unknown, success = true) {
    broadcast({ type: "response", command, success, data });
  }

  // ---------- To-dos checklist ----------
  // Sessions keep the latest checklist as a custom entry; the web UI renders it
  // as a collapsible panel above the composer. State is restored on session
  // start and on get_todos so switching sessions never shows the old list.
  type TodoStatus = "pending" | "in_progress" | "completed";
  type TodoItem = { content: string; status: TodoStatus };
  const TODO_CUSTOM_TYPE = "appello-todos";
  let todos: TodoItem[] = [];

  function normalizeTodos(raw: any): TodoItem[] {
    const out: TodoItem[] = [];
    if (!Array.isArray(raw)) return out;
    for (const item of raw) {
      if (out.length >= 100) break;
      if (!item || typeof item !== "object") continue;
      const content = String((item as any).content ?? "").trim();
      if (!content) continue;
      const value = String((item as any).status ?? "pending").trim().toLowerCase();
      const status: TodoStatus =
        value === "completed" || value === "complete" || value === "done"
          ? "completed"
          : value === "in_progress" || value === "in-progress" || value === "inprogress" || value === "active"
            ? "in_progress"
            : "pending";
      out.push({ content, status });
    }
    return out;
  }

  function publicTodos(): TodoItem[] {
    return todos.map((t) => ({ content: t.content, status: t.status }));
  }

  function todosFromSession(ctx: any): TodoItem[] {
    let entries: any[] = [];
    try {
      const sm = ctx?.sessionManager;
      entries = sm?.getBranch?.() ?? sm?.getEntries?.() ?? [];
    } catch {
      return [];
    }
    let latest: any = null;
    for (const entry of entries) {
      if (
        entry &&
        entry.type === "custom" &&
        entry.customType === TODO_CUSTOM_TYPE &&
        entry.data &&
        Array.isArray(entry.data.todos)
      ) {
        latest = entry.data.todos;
      }
    }
    return normalizeTodos(latest);
  }

  function syncTodosFromSession(ctx: any) {
    try {
      todos = todosFromSession(ctx);
    } catch {
      // Keep the last in-memory state if the session manager is unavailable.
    }
  }

  function publishTodos() {
    broadcast({ type: "todo_changed", todos: publicTodos() });
  }

  // ---------- Access modes ----------
  // Full access is the default (it was the old fixed behavior). The other modes
  // gate tool calls: Read Only blocks mutations/commands, Workspace Write
  // allows local file access and asks about commands or paths outside the
  // workspace. The mode is persisted in the session, like the To-dos list.
  type PermissionMode = "read-only" | "workspace-write" | "full";
  const PERMISSION_CUSTOM_TYPE = "appello-permission";
  let permissionMode: PermissionMode = "full";
  const pendingPermissions = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; resolve: (allow: boolean) => void }
  >();
  const READ_ONLY_TOOLS = new Set(["read", "grep", "find", "ls", "glob"]);
  const SAFE_TOOLS = new Set([
    "todo_write",
    "goal_complete",
    "goal_blocked",
    "tool_search",
    "web_search",
    "web_fetch",
    "web_crawl",
    "web_screenshot",
    "vcc_recall",
  ]);
  const FILE_TOOLS = new Set(["read", "write", "edit", "grep", "find", "ls", "glob"]);
  const COMMAND_TOOLS = new Set(["bash", "powershell", "background_job", "codemode"]);

  function normalizePermissionMode(raw: any): PermissionMode {
    const value = String(raw ?? "").trim().toLowerCase();
    if (value === "read-only" || value === "readonly" || value === "read_only" || value === "read only") return "read-only";
    if (value === "workspace-write" || value === "workspace_write" || value === "workspace write" || value === "workspace") return "workspace-write";
    return "full";
  }

  function permissionLabel(mode: PermissionMode): string {
    return mode === "read-only" ? "Read Only" : mode === "workspace-write" ? "Workspace Write" : "Full access";
  }

  function permissionFromSession(ctx: any): PermissionMode | null {
    let entries: any[] = [];
    try {
      const sm = ctx?.sessionManager;
      entries = sm?.getBranch?.() ?? sm?.getEntries?.() ?? [];
    } catch {
      return null;
    }
    let latest: any = null;
    for (const entry of entries) {
      if (entry && entry.type === "custom" && entry.customType === PERMISSION_CUSTOM_TYPE && entry.data) {
        latest = entry.data.mode;
      }
    }
    return latest == null ? null : normalizePermissionMode(latest);
  }

  function syncPermissionFromSession(ctx: any) {
    const mode = permissionFromSession(ctx);
    if (mode !== null) permissionMode = mode;
  }

  function publishPermission() {
    broadcast({ type: "permission_changed", mode: permissionMode });
  }

  function sendTransient(obj: unknown) {
    const line = JSON.stringify(obj);
    for (const write of clients) {
      try { write(line); } catch { /* dead client */ }
    }
  }

  function expandPath(raw: string): string {
    const p = raw.trim();
    if (!p) return p;
    if (p === "~") return homedir();
    if (p.startsWith("~/") || p.startsWith("~\\")) return join(homedir(), p.slice(2));
    if (/^~[A-Za-z0-9_.-]+/.test(p)) return join(homedir(), "..", p.slice(1));
    return p;
  }

  // Resolve a path typed/clicked by the user: strip quotes, expand ~ and
  // Git-Bash /c/... drive paths, and anchor relative paths at the active chat.
  function resolveUserPath(raw: string): string {
    let p = raw.trim().replace(/^["']+|["']+$/g, "");
    p = expandPath(p);
    if (process.platform === "win32") {
      const m = /^\/([A-Za-z])(?:($|\/.*))/.exec(p);
      if (m) p = m[1].toUpperCase() + ":\\" + (m[2] ? m[2].replace(/\//g, "\\") : "");
    }
    if (!isAbsolute(p)) {
      let base = process.cwd();
      try { base = selectedCwd() || base; } catch { /* keep process.cwd */ }
      return resolve(base, p);
    }
    return resolve(p);
  }

  function canonicalPath(raw: string, cwd: string): string {
    const expanded = expandPath(raw);
    // Git-Bash/MSYS drive paths: /c/Users/... -> C:\Users\..., /f -> F:\
    let mapped = expanded;
    if (process.platform === "win32") {
      const m = /^\/([A-Za-z])(?:($|\/.*))/.exec(expanded);
      if (m) mapped = m[1].toUpperCase() + ":\\" + (m[2] ? m[2].replace(/\//g, "\\") : "");
    }
    let target = isAbsolute(mapped) ? resolve(mapped) : resolve(cwd, mapped);
    try {
      target = realpathSync.native(target);
    } catch {
      const parent = dirname(target);
      if (parent !== target) {
        try { target = join(realpathSync.native(parent), basename(target)); } catch { /* keep resolved path */ }
      }
    }
    return target;
  }

  function isInsideWorkspace(raw: string, cwd: string): boolean {
    try {
      const target = canonicalPath(raw, cwd);
      const root = canonicalPath(cwd, cwd);
      const norm = process.platform === "win32" ? (s: string) => s.toLowerCase() : (s: string) => s;
      const rel = relative(norm(root), norm(target));
      return rel === "" || (!rel.startsWith(".." + sep) && rel !== ".." && !isAbsolute(rel));
    } catch {
      return false;
    }
  }

  // Path-like tokens inside a command line: Windows drive paths, UNC, ~, POSIX
  // absolute paths (including Git-Bash /c/... and /f/...), and .. escapes.
  // Plain relative words (axin, src\main.ts) resolve against the working folder
  // and are not tokens.
  const COMMAND_PATH_RE = /(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'`|<>]*|\\\\[^\s"'`|<>]*|(?<![A-Za-z0-9_])~[^\s"'`|<>]*|(?<![A-Za-z0-9_.:/-])\/[^\s"'`|<>]*|(?<![A-Za-z0-9_.])\.\.(?:[\\/][^\s"'`|<>]*)?(?=$|[\s"'`|<>;:,)\]])/g;
  const URL_TOKEN_RE = /\b(?:https?|ftp|wss?):\/\/[^\s"'`|<>]+/gi;

  function envValue(name: string, base: string): string | null {
    if (name === "HOME" || name === "USERPROFILE") return process.env[name] || homedir();
    if (name === "PWD" || name === "CD") return base;
    const key = process.platform === "win32"
      ? Object.keys(process.env).find((k) => k.toLowerCase() === name.toLowerCase())
      : name;
    const value = key ? process.env[key] : undefined;
    return value == null ? null : value;
  }

  // Expand $VAR, ${VAR} and %VAR% before scanning. Unknown variables become a
  // path outside the workspace so they cannot slip through silently.
  function expandCommandVars(command: string, base: string): string {
    const outside = process.platform === "win32" ? "C:\\__unknown_env__" : "/__unknown_env__";
    const sub = (name: string) => envValue(name, base) ?? outside;
    return command
      .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => sub(name))
      .replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (_, name) => sub(name))
      .replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (_, name) => sub(name));
  }

  function commandOutsidePaths(command: string, workingDir: string, cwd: string): string[] {
    const base = workingDir || cwd;
    const out: string[] = [];
    const seen = new Set<string>();
    const push = (p: string) => { if (p && !seen.has(p)) { seen.add(p); out.push(p); } };
    if (workingDir && !isInsideWorkspace(workingDir, cwd)) push(workingDir);
    const text = expandCommandVars(command, base).replace(URL_TOKEN_RE, " ");
    for (const match of text.match(COMMAND_PATH_RE) || []) {
      const token = match.replace(/^["'`]+|["'`]+$/g, "");
      if (token && !isInsideWorkspace(token, base)) push(token);
    }
    return out;
  }

  // ---------- Command descriptions for the approval dialog ----------
  // Purely presentational: splits a command on shell connectors and translates
  // well-known programs into a short plain-English phrase. No network or model
  // call; unknown programs fall back to a generic "Run <program>".
  type CommandStep = { verb: string; text: string; via?: string };

  function splitCommandSegments(command: string): Array<{ text: string; connector: string }> {
    const segments: Array<{ text: string; connector: string }> = [];
    let cur = "";
    let quote = "";
    let connector = "";
    const push = (next: string) => {
      const text = cur.trim();
      if (text) segments.push({ text, connector });
      cur = "";
      connector = next;
    };
    for (let i = 0; i < command.length; i++) {
      const ch = command[i];
      if (quote) {
        cur += ch;
        if (ch === quote && command[i - 1] !== "\\") quote = "";
        continue;
      }
      if (ch === "'" || ch === '"' || ch === "`") { quote = ch; cur += ch; continue; }
      const two = command.slice(i, i + 2);
      if (two === "&&") { push("then"); i++; continue; }
      if (two === "||") { push("or else"); i++; continue; }
      if (ch === "|") { push("piped to"); continue; }
      if (ch === ";" || ch === "\n" || ch === "\r") { if (ch !== "\r") push("then"); continue; }
      cur += ch;
    }
    push("");
    return segments;
  }

  function tokenizeCommandSegment(segment: string): string[] {
    const tokens: string[] = [];
    let cur = "";
    let quote = "";
    const flush = () => { if (cur) { tokens.push(cur); cur = ""; } };
    for (let i = 0; i < segment.length; i++) {
      const ch = segment[i];
      if (quote) {
        if (ch === quote) quote = "";
        else cur += ch;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === "`") { quote = ch; continue; }
      if (/\s/.test(ch)) { flush(); continue; }
      if (ch === ">") {
        if (cur && /^[0-9&]+$/.test(cur)) cur = "";
        flush();
        if (segment[i + 1] === ">") { tokens.push(">>"); i++; }
        else if (segment[i + 1] === "&") {
          i++;
          while (i + 1 < segment.length && /[0-9]/.test(segment[i + 1])) i++;
          tokens.push(">&");
        } else tokens.push(">");
        continue;
      }
      if (ch === "<") {
        flush();
        if (segment[i + 1] === "<") { tokens.push("<<"); i++; }
        else tokens.push("<");
        continue;
      }
      cur += ch;
    }
    flush();
    return tokens;
  }

  function shortCommandTarget(raw: string): string {
    const cleaned = String(raw || "").replace(/^["'`]+|["'`]+$/g, "").replace(/[;,]+$/, "");
    if (!cleaned) return "";
    const parts = cleaned.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
    return parts[parts.length - 1] || cleaned;
  }

  function describeCommandStep(segment: string): CommandStep | null {
    const tokens = tokenizeCommandSegment(segment);
    if (!tokens.length) return null;
    let redirect = "";
    let append = false;
    const args: string[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t === ">" || t === ">>") {
        const next = tokens[i + 1] || "";
        if (next && !next.startsWith("&")) { redirect = next; append = t === ">>"; i++; }
        else if (next) i++;
        continue;
      }
      if (t === ">&") continue;
      if (t === "<" || t === "<<") { i++; continue; }
      args.push(t);
    }
    const wrappers = new Set(["sudo", "command", "nohup", "time", "env", "exec"]);
    let idx = 0;
    while (idx < args.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(args[idx]) || wrappers.has(args[idx].toLowerCase()))) idx++;
    const targetNote = redirect ? (append ? " (appends to " : " (writes to ") + shortCommandTarget(redirect) + ")" : "";
    if (idx >= args.length) {
      return redirect
        ? { verb: "redirect", text: (append ? "Append output to " : "Write output to ") + shortCommandTarget(redirect) }
        : null;
    }
    const verb = shortCommandTarget(args[idx]).toLowerCase().replace(/\.exe$/, "");
    const rest = args.slice(idx + 1);
    const named = rest.filter((a) => !a.startsWith("-"));
    const names = (list: string[]) => list.map(shortCommandTarget).filter(Boolean).join(", ");
    const first = named.length ? shortCommandTarget(named[0]) : "";

    switch (verb) {
      case "echo":
      case "printf":
        return redirect
          ? { verb, text: (append ? "Append text to " : "Write text to ") + shortCommandTarget(redirect) + (append ? "" : " (overwrites)") }
          : { verb, text: "Print text to the output" };
      case "cat":
      case "type":
      case "get-content":
        return {
          verb,
          text: "Read and display " + (named.length ? names(named) : "the input")
            + (redirect ? " (writes to " + shortCommandTarget(redirect) + ")" : ""),
        };
      case "ls":
      case "dir":
      case "get-childitem":
      case "gci":
        return {
          verb: verb === "get-childitem" || verb === "gci" ? "ls" : verb,
          text: named.length ? "List files in " + names(named) : "List files in the current folder",
        };
      case "pwd":
      case "get-location":
        return { verb, text: "Show the current folder" };
      case "cd":
      case "chdir":
      case "pushd":
      case "set-location":
        return { verb, text: "Change folder to " + (first || "home") };
      case "cp":
      case "copy":
      case "copy-item":
        return {
          verb,
          text: named.length >= 2
            ? "Copy " + shortCommandTarget(named[0]) + " to " + shortCommandTarget(named[1])
            : "Copy files",
        };
      case "mv":
      case "move":
      case "move-item":
      case "ren":
      case "rename":
      case "rename-item":
        return {
          verb,
          text: named.length >= 2
            ? "Move " + shortCommandTarget(named[0]) + " to " + shortCommandTarget(named[1])
            : "Move or rename files",
        };
      case "rm":
      case "del":
      case "erase":
      case "rmdir":
      case "rd":
      case "remove-item":
        return { verb, text: "Delete " + (named.length ? names(named) : "files or folders") };
      case "mkdir":
      case "md":
      case "new-item":
        return { verb, text: "Create " + (named.length ? "folder " + names(named) : "a folder") };
      case "touch":
        return { verb, text: "Create or update " + (named.length ? names(named) : "a file") };
      case "grep":
      case "egrep":
      case "fgrep":
      case "rg":
      case "findstr":
      case "select-string":
        return { verb, text: "Search inside files" + (named.length ? " for " + JSON.stringify(named[0]) : "") };
      case "find":
        return { verb, text: "Find files" + (named.length ? " matching " + names(named) : "") };
      case "head":
      case "tail":
        return { verb, text: "Show the " + (verb === "head" ? "start" : "end") + " of " + (named.length ? names(named) : "a file") };
      case "sed":
      case "awk":
        return { verb, text: "Edit or transform text" + targetNote };
      case "git": {
        let sub = "";
        for (let i = 0; i < rest.length; i++) {
          const a = rest[i];
          if (a === "-C" || a === "-c" || a === "--git-dir" || a === "--work-tree") { i++; continue; }
          if (a.startsWith("-")) continue;
          sub = a.toLowerCase();
          break;
        }
        const gitText: Record<string, string> = {
          status: "Show git status",
          diff: "Show git changes",
          log: "Show git history",
          add: "Stage changes for git",
          commit: "Record a git commit",
          push: "Push git commits to the remote",
          pull: "Pull git updates from the remote",
          fetch: "Fetch git updates from the remote",
          checkout: "Switch git branch or restore files",
          switch: "Switch git branch",
          branch: "List or manage git branches",
          clone: "Clone a git repository",
          init: "Initialize a git repository",
          reset: "Reset git changes",
          stash: "Stash git changes",
        };
        return { verb, text: gitText[sub] || "Run git" + (sub ? " " + sub : " command") };
      }
      case "npm":
      case "pnpm":
      case "yarn":
      case "bun":
        return { verb, text: "Run " + verb + " " + (rest[0] || "command") };
      case "node":
      case "python":
      case "python3":
      case "py":
      case "deno":
      case "tsx":
      case "ts-node":
      case "ruby":
      case "php":
      case "perl":
        return { verb, text: "Run a script with " + verb + (named.length ? " (" + shortCommandTarget(named[0]) + ")" : "") };
      case "curl":
      case "wget":
      case "iwr":
      case "invoke-webrequest": {
        const oi = rest.findIndex((a) => a === "-o" || a === "--output" || a === "-O");
        const out = oi >= 0 ? shortCommandTarget(rest[oi + 1] || "") : "";
        return { verb, text: "Download from a URL" + (out ? " to " + out : "") + targetNote };
      }
      case "tar":
      case "zip":
      case "unzip":
      case "7z":
      case "compress-archive":
      case "expand-archive":
        return { verb, text: "Archive or extract files" + targetNote };
      case "chmod":
      case "icacls":
      case "attrib":
        return { verb, text: "Change file permissions" + targetNote };
      case "chown":
        return { verb, text: "Change file ownership" + targetNote };
      case "whoami":
        return { verb, text: "Show the current user" };
      case "ps":
      case "tasklist":
      case "get-process":
        return { verb, text: "List running processes" };
      case "taskkill":
      case "kill":
      case "stop-process":
        return { verb, text: "Stop a running process" };
      case "powershell":
      case "pwsh":
      case "cmd":
        return { verb, text: "Run a " + (verb === "cmd" ? "Command Prompt" : "PowerShell") + " command" + targetNote };
      default:
        return { verb, text: "Run " + verb + targetNote };
    }
  }

  function describeCommand(command: string): { summary: string; steps: CommandStep[] } {
    const raw: CommandStep[] = [];
    for (const segment of splitCommandSegments(command)) {
      const step = describeCommandStep(segment.text);
      if (step) raw.push({ ...step, via: segment.connector || undefined });
    }
    const steps = raw.slice(0, 8);
    if (raw.length > steps.length) steps.push({ verb: "…", text: (raw.length - steps.length) + " more command(s)", via: "then" });
    const summary = steps
      .map((s, i) => (i ? (s.via || "then") + " " : "") + s.text.charAt(0).toLowerCase() + s.text.slice(1))
      .join(", ");
    return { summary, steps };
  }

  function inputPaths(toolName: string, input: any): string[] {
    const out: string[] = [];
    if (!input || typeof input !== "object") return out;
    const add = (value: any) => {
      if (typeof value === "string" && value.trim()) out.push(value.trim());
    };
    if (FILE_TOOLS.has(toolName)) {
      add(input.path);
      add(input.file_path);
      add(input.filePath);
    } else {
      add(input.path);
      add(input.file_path);
      add(input.filePath);
      add(input.cwd);
    }
    return out;
  }

  function permissionGate(
    toolName: string,
    input: any,
    cwd: string,
  ): {
    decision: "allow" | "block" | "approval";
    title?: string;
    hint?: string;
    detail?: string;
    blockReason?: string;
    summary?: string;
    steps?: CommandStep[];
  } {
    if (permissionMode === "full" || SAFE_TOOLS.has(toolName)) return { decision: "allow" };
    if (permissionMode === "read-only") {
      if (READ_ONLY_TOOLS.has(toolName)) return { decision: "allow" };
      return {
        decision: "block",
        blockReason: "Read Only mode: " + toolName + " is blocked. Switch to Workspace Write or Full access to use it.",
      };
    }

    // Workspace Write: local file operations are fine, everything else asks.
    if (FILE_TOOLS.has(toolName)) {
      const outside = inputPaths(toolName, input).filter((p) => !isInsideWorkspace(p, cwd));
      if (!outside.length) return { decision: "allow" };
      return {
        decision: "approval",
        title: "Access outside the workspace?",
        hint: "Workspace Write mode asks before accessing files outside the current workspace.",
        detail: outside.join("\n"),
      };
    }
    if (COMMAND_TOOLS.has(toolName)) {
      const command = String((input && (input.command ?? input.cmd ?? input.code)) ?? "").trim();
      const workingDir = String((input && input.cwd) ?? "").trim();
      const outside = commandOutsidePaths(command, workingDir, cwd);
      if (!outside.length) return { decision: "allow" };
      const described = describeCommand(command);
      return {
        decision: "approval",
        title: toolName === "background_job" ? "Run a background command?" : "Run this command?",
        hint: "Workspace Write mode asks before a command reaches outside the workspace.",
        detail: (command || "(no command)") + (workingDir ? "\n\nWorking folder: " + workingDir : "") + "\n\nTouches: " + outside.join("\n"),
        summary: described.summary,
        steps: described.steps,
      };
    }
    let detail = "";
    try { detail = JSON.stringify(input, null, 2); } catch { detail = String(input); }
    if (detail.length > 2000) detail = detail.slice(0, 2000) + "\n...";
    return {
      decision: "approval",
      title: "Allow " + toolName + "?",
      hint: "Workspace Write mode asks before unclassified tools.",
      detail: detail || "(no arguments)",
    };
  }

  async function askPermission(
    gate: { title?: string; hint?: string; detail?: string; toolName?: string; summary?: string; steps?: CommandStep[] },
    ctx: any,
  ): Promise<boolean> {
    const title = gate.title || "Permission required";
    const hint = gate.hint || "Workspace Write mode needs your approval.";
    const detail = gate.detail || "";
    const steps = Array.isArray(gate.steps) ? gate.steps : [];
    const describeText = steps.length
      ? "What this does:\n" + steps
          .map((s, i) => (i ? "  " + (s.via || "then").toUpperCase() + "\n" : "") + "  " + s.verb + " — " + s.text)
          .join("\n") + "\n\n"
      : "";
    if (clients.size === 0) {
      try {
        if (ctx?.ui && typeof ctx.ui.confirm === "function") {
          return !!(await ctx.ui.confirm(title, (hint ? hint + "\n\n" : "") + describeText + detail));
        }
      } catch { /* fall through to deny */ }
      return false;
    }
    return new Promise<boolean>((resolve) => {
      const id = "perm-" + randomBytes(6).toString("hex");
      const timer = setTimeout(() => {
        pendingPermissions.delete(id);
        resolve(false);
      }, 180000);
      pendingPermissions.set(id, {
        timer,
        resolve: (allow: boolean) => {
          clearTimeout(timer);
          resolve(allow);
        },
      });
      sendTransient({
        type: "permission_request",
        id,
        tool: gate.toolName || "",
        title,
        hint,
        detail,
        summary: gate.summary || "",
        steps,
        mode: permissionMode,
      });
    });
  }

  pi.on("tool_call", async (event: any, ctx: any) => {
    if (!event) return;
    if (ctx) syncPermissionFromSession(ctx);
    // Remote-control tools are gated on the armed state, never on the
    // permission mode: the user arms them from the chat bar, and the arm dies
    // with the turn, the session, or after five minutes of silence.
    const rcToolName = String(event.toolName || "");
    if (rcToolName.startsWith("rc_")) {
      const rcArm = rcActiveArm();
      if (!rcArm) {
        return { block: true, reason: "Remote control is OFF. The user must click the monitor button in the chat bar to arm it." };
      }
      const rcCur = ctxRef?.sessionManager?.getSessionFile?.() ?? null;
      if (rcArm.sessionFile && rcCur && !samePath(rcArm.sessionFile, rcCur)) {
        return { block: true, reason: "Remote control was armed for a different chat. Ask the user to turn it on again." };
      }
      if (permissionMode === "read-only") {
        return { block: true, reason: "Read Only mode blocks remote-control tools. Switch to Full access to use them." };
      }
      return;
    }
    if (permissionMode === "full") return;
    const toolName = String(event.toolName || "");
    const cwd = String(ctx?.cwd || ctxRef?.cwd || process.cwd());
    const gate = permissionGate(toolName, event.input, cwd);
    if (gate.decision === "allow") return;
    if (gate.decision === "block") {
      return { block: true, reason: gate.blockReason || "Blocked by permission mode" };
    }
    const allowed = await askPermission({ ...gate, toolName }, ctx);
    if (!allowed) {
      return {
        block: true,
        reason: "Permission denied by the user: " + (gate.title || toolName) + ". The tool call was not executed.",
      };
    }
    return;
  });

  // Cumulative token usage for the status strip, mirroring pi's own footer:
  // summed over every session entry, cache hit rate from the newest assistant
  // turn, context fill from getContextUsage().
  function usageOf(ctx: ExtensionContext) {
    const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    let cacheHitRate: number | null = null;
    const sm: any = ctx.sessionManager;
    const entries: any[] = sm.getEntries?.() ?? sm.getBranch?.() ?? [];
    const add = (u: any) => {
      if (!u) return;
      totals.input += u.input || 0;
      totals.output += u.output || 0;
      totals.cacheRead += u.cacheRead || 0;
      totals.cacheWrite += u.cacheWrite || 0;
    };
    for (const e of entries) {
      if (e.type === "usage") add(e.usage);
      else if (e.type === "message" && e.message?.role === "assistant") {
        add(e.message.usage);
        const u = e.message.usage || {};
        const prompt = (u.input || 0) + (u.cacheRead || 0) + (u.cacheWrite || 0);
        if (prompt > 0) cacheHitRate = ((u.cacheRead || 0) / prompt) * 100;
      } else if (e.type === "message" && e.message?.role === "toolResult" && e.message.usage) {
        add(e.message.usage);
      } else if ((e.type === "branch_summary" || e.type === "compaction") && e.usage) {
        add(e.usage);
      }
    }
    const cu: any = (ctx as any).getContextUsage?.();
    return {
      ...totals,
      cacheHitRate,
      contextTokens: cu?.tokens ?? null,
      contextPercent: cu?.percent ?? null,
      contextWindow: cu?.contextWindow ?? (ctx.model as any)?.contextWindow ?? 0,
    };
  }

  function stateOf(ctx: ExtensionContext) {
    return {
      model: ctx.model ? { name: ctx.model.name, id: ctx.model.id, provider: (ctx.model as any).provider } : null,
      thinkingLevel: pi.getThinkingLevel(),
      sessionFile: ctx.sessionManager.getSessionFile() ?? null,
      isStreaming: !ctx.isIdle(),
      usage: usageOf(ctx),
      goal: publicGoal(),
      teamwork: teamworkEnabled(),
      theme: currentThemeState(ctx),
    };
  }

  // ---------- web UI themes ----------
  // The theme picker offers pi's themes. The web UI maps a pi theme's resolved
  // tokens onto its own CSS variables so the browser/desktop view follows the
  // selection. "system" keeps the original Appello dark palette.
  const WEB_THEME_DEFAULT: Record<string, string> = {
    bg: "#131314", side: "#1b1b1c", panel: "#1a1a1b", panel2: "#202023", card: "#232325",
    border: "#2c2c30", fg: "#e9e9ec", dim: "#8e8f96", accent: "#6f8ef7", user: "#22262e",
    err: "#e5737c", ok: "#6fc79a", blue: "#7ba4f7", green: "#6fc79a", yellow: "#d9b45a", violet: "#a79ae0",
    s0: "#131314", s1: "#1a1a1c", s2: "#1f1f22", s3: "#232325", s4: "#2a2a2e",
    s5: "#303035", s6: "#36363b", s7: "#3f3f45", s8: "#4a4a50",
    t0: "#7c7c84", t1: "#8e8f96", t2: "#9b9ca3", t3: "#b9bac1", t4: "#d5d5da", t5: "#e9e9ec", t6: "#ffffff",
    "accent-soft": "#9db0ef", "accent-pale": "#c7d2ff", "accent-dim": "#4f66c9",
    "accent-bg": "#1b2233", "accent-bg2": "#262f45", "accent-border": "#2e3a55",
    "violet-soft": "#b8a7e8", "violet-pale": "#d8ccff", "violet-bg": "#221e2b", "violet-border": "#3d3357",
    "green-soft": "#8fe3ad", "green-pale": "#b9d9c5", "green-bg": "#121a16", "green-border": "#2f6b4d", "green-bright": "#42c07a",
    "red-soft": "#ff9aab", "red-pale": "#ffc2cb", "red-bg": "#1b1317", "red-border": "#4a3038", "red-bright": "#ff6b6b",
    "yellow-soft": "#e3c06a", "yellow-pale": "#ffd08a", "yellow-bg": "#2a2415", "yellow-border": "#4a3d22",
    orange: "#eda36b", "orange-soft": "#f0b88a", "orange-bg": "#2a2118", "orange-border": "#4a3725",
    cyan: "#6fd3da", "cyan-soft": "#a3e6ea",
    "tool-bg": "#14161c", "code-bg": "#131820", "code-head": "#171b22", "on-accent": "#ffffff",
    shadow: "rgba(0,0,0,.5)", "shadow-soft": "rgba(0,0,0,.35)", overlay: "rgba(0,0,0,.55)", "overlay-strong": "rgba(0,0,0,.82)",
  };
  function themeRgbHex(r: number, g: number, b: number): string {
    const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
    return `#${ch(r)}${ch(g)}${ch(b)}`;
  }
  function themeHexRgb(hex: string): [number, number, number] {
    let c = String(hex || "").trim().replace(/^#/, "");
    if (c.length === 3) c = c.split("").map((x) => x + x).join("");
    if (c.length !== 6) return [128, 128, 128];
    const n = Number.parseInt(c, 16);
    if (!Number.isFinite(n)) return [128, 128, 128];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function themeMix(a: string, b: string, amount: number): string {
    const [r1, g1, b1] = themeHexRgb(a);
    const [r2, g2, b2] = themeHexRgb(b);
    const m = Math.max(0, Math.min(1, amount));
    return themeRgbHex(r1 + (r2 - r1) * m, g1 + (g2 - g1) * m, b1 + (b2 - b1) * m);
  }
  function themeLuminance(hex: string): number {
    const [r, g, b] = themeHexRgb(hex).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function themeColorHex(value: any, fallback: string): string {
    try {
      if (!value) return fallback;
      if (typeof value === "string") return value.startsWith("#") ? value : fallback;
      if (value.kind === "rgb") return themeRgbHex(value.r, value.g, value.b);
      if (value.kind === "indexed") {
        const rgb = indexedColor(value.index);
        return rgb ? themeRgbHex(rgb[0], rgb[1], rgb[2]) : fallback;
      }
      if (value.kind === "oklch") {
        const hr = (value.h * Math.PI) / 180;
        const a = value.c * Math.cos(hr), b = value.c * Math.sin(hr);
        const l_ = value.l + 0.3963377774 * a + 0.2158037573 * b;
        const m_ = value.l - 0.1055613458 * a - 0.0638541728 * b;
        const s_ = value.l - 0.0894841775 * a - 1.2914855480 * b;
        const l3 = l_ ** 3, m3 = m_ ** 3, s3 = s_ ** 3;
        const lin = [
          4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
          -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
          -0.0041960863 * l3 - 0.7034186147 * m3 + 1.7076147010 * s3,
        ];
        const rgb = lin.map((v) => {
          const c = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055;
          return Math.max(0, Math.min(255, Math.round(c * 255)));
        });
        return themeRgbHex(rgb[0], rgb[1], rgb[2]);
      }
    } catch { /* fall through */ }
    return fallback;
  }
  function themePaletteFor(ctx: ExtensionContext | undefined, name: string): { name: string; appearance: string; palette: Record<string, string> } | null {
    if (!name || name === "system") {
      return { name: "system", appearance: "dark", palette: { ...WEB_THEME_DEFAULT } };
    }
    let th: any = null;
    try { th = ctx?.ui.getTheme(name); } catch { th = null; }
    if (!th || !th.colors) return null;
    try {
      const light = String(th.appearance || "dark") === "light";
      const contrast = light ? "#000000" : "#ffffff";
      const shade = light ? "#ffffff" : "#000000";
      const tok = (token: string, fallback: string) => themeColorHex(th.colors[token], fallback);
      const txt = tok("text", light ? "#2c2c2e" : "#e9e9ec");
      const muted = tok("muted", light ? "#5f6368" : "#9b9ca3");
      const dim = tok("dim", light ? "#74777c" : "#8e8f96");
      const accent = tok("accent", light ? "#7459b4" : "#a798d7");
      const success = tok("success", light ? "#2f7d57" : "#68b78d");
      const error = tok("error", light ? "#c8253d" : "#ea7f81");
      const warning = tok("warning", light ? "#8f6802" : "#cd9a22");
      const mdCode = tok("mdCode", accent);
      const mdLink = tok("mdLink", accent);
      const rawBg = tok("toolPendingBg", light ? "#f0f0f1" : "#1e1e20");
      const bg0 = themeMix(rawBg, shade, 0.25);
      const user = tok("userMessageBg", themeMix(bg0, accent, 0.15));
      const s = (ratio: number) => themeMix(bg0, txt, ratio);
      const textMix = (ratio: number) => themeMix(muted, txt, ratio);
      const accentSoft = themeMix(accent, txt, 0.30);
      const accentPale = themeMix(accent, txt, 0.60);
      const accentDim = themeMix(accent, bg0, 0.35);
      const violet = mdCode;
      const orange = themeMix(warning, error, 0.35);
      const cyan = themeMix(accent, success, 0.5);
      const onAccent = themeLuminance(accent) > 0.45 ? "#111114" : "#ffffff";
      const a = (alpha: number) => `rgba(0,0,0,${light ? Math.max(0.12, alpha * 0.45) : alpha})`;
      const palette: Record<string, string> = {
        bg: bg0, side: s(0.02), panel: s(0.03), panel2: s(0.045), card: s(0.06), border: s(0.13),
        fg: txt, dim: muted,
        accent, blue: mdLink, violet, ok: success, green: success, err: error, yellow: warning,
        s0: bg0, s1: s(0.02), s2: s(0.035), s3: s(0.05), s4: s(0.065),
        s5: s(0.085), s6: s(0.11), s7: s(0.15), s8: s(0.21),
        t0: dim, t1: muted, t2: textMix(0.25), t3: textMix(0.55), t4: textMix(0.80), t5: txt, t6: themeMix(txt, contrast, 0.30),
        "accent-soft": accentSoft, "accent-pale": accentPale, "accent-dim": accentDim,
        "accent-bg": themeMix(bg0, accent, 0.12), "accent-bg2": themeMix(bg0, accent, 0.22), "accent-border": themeMix(bg0, accent, 0.35),
        "violet-soft": themeMix(violet, txt, 0.35), "violet-pale": themeMix(violet, txt, 0.60),
        "violet-bg": themeMix(bg0, violet, 0.12), "violet-border": themeMix(bg0, violet, 0.32),
        "green-soft": themeMix(success, txt, 0.35), "green-pale": themeMix(success, txt, 0.60),
        "green-bg": themeMix(bg0, success, 0.12), "green-border": themeMix(bg0, success, 0.32), "green-bright": success,
        "red-soft": themeMix(error, txt, 0.35), "red-pale": themeMix(error, txt, 0.60),
        "red-bg": themeMix(bg0, error, 0.12), "red-border": themeMix(bg0, error, 0.32), "red-bright": error,
        "yellow-soft": themeMix(warning, txt, 0.35), "yellow-pale": themeMix(warning, txt, 0.60),
        "yellow-bg": themeMix(bg0, warning, 0.12), "yellow-border": themeMix(bg0, warning, 0.32),
        orange, "orange-soft": themeMix(orange, txt, 0.35),
        "orange-bg": themeMix(bg0, orange, 0.12), "orange-border": themeMix(bg0, orange, 0.32),
        cyan, "cyan-soft": themeMix(cyan, txt, 0.35),
        "tool-bg": s(0.05), "code-bg": s(0.04), "code-head": s(0.065), "on-accent": onAccent,
        shadow: a(0.5), "shadow-soft": a(0.35), overlay: a(0.55), "overlay-strong": a(0.82),
        user,
      };
      return { name, appearance: light ? "light" : "dark", palette };
    } catch {
      return null;
    }
  }
  function currentThemeState(ctx: ExtensionContext | undefined) {
    let name = "system";
    try { name = (ctx?.ui as any)?.theme?.name || name; } catch { /* keep system */ }
    return themePaletteFor(ctx, name) || themePaletteFor(ctx, "system")!;
  }
  function messagesOf(ctx: ExtensionContext) {
    return (ctx.sessionManager.getBranch() ?? [])
      .filter((e: any) => e.type === "message")
      .map((e: any) => ({ ...e.message, ts: e.timestamp }));
  }

  // The 16 basic ANSI colors (Win10-ish palette) + the 240 6x6x6 cube.
  // Used to resolve indexed theme colors to CSS rgb() for the web UI.
  const ANSI16 = [
    [0, 0, 0], [205, 49, 49], [13, 188, 121], [229, 229, 16],
    [61, 105, 214], [206, 69, 206], [32, 172, 221], [250, 250, 250],
    [102, 102, 102], [241, 76, 76], [35, 209, 139], [245, 245, 67],
    [110, 150, 238], [206, 129, 238], [72, 206, 221], [255, 255, 255],
  ];
  function indexedColor(n: number): [number, number, number] | null {
    if (n < 16) return ANSI16[n];
    if (n < 232) {
      const i = n - 16;
      // xterm 6x6x6 cube: level v maps to v * 255/5.
      const L = (v: number) => Math.round((v / 5) * 255);
      return [L(Math.floor(i / 36)), L(Math.floor((i / 6) % 6)), L(i % 6)];
    }
    const g = 8 + (n - 232) * 10;
    return [g, g, g];
  }
  // ---------- forward the event bus ----------
  for (const ev of FORWARDED) {
    pi.on(ev as any, (event: any, ctx) => {
      if (!ctxRef) {
        ctxRef = ctx;
        // First activity since load: push live state + history so connected
        // phones stop showing an empty chat.
        respond("get_state", stateOf(ctx));
        respond("get_messages", { messages: messagesOf(ctx) });
      }
      broadcast(event);
      if (ev === "tool_execution_start" || ev === "tool_execution_end") {
        const toolName = String(event?.toolName || "");
        const id = String(event?.toolCallId ?? "");
        if (ev === "tool_execution_start") {
          const a = webActivityFor(toolName, event?.args);
          if (a) {
            WEB_PEEK_ACTIVE.set(id, a);
            broadcast({
              type: "web_activity",
              phase: "start",
              id,
              tool: toolName,
              url: a.url,
              ...(a.query ? { query: a.query } : {}),
              label: a.label,
              source: "chat",
            });
          }
        } else {
          // `tool_execution_end` has no `args`: the cached start supplies the
          // url/query. A known web tool name alone still emits the end so the
          // UI's peek tab closes even if its start was never observed.
          const cached = WEB_PEEK_ACTIVE.get(id);
          WEB_PEEK_ACTIVE.delete(id);
          if (cached || isWebPeekTool(toolName)) {
            broadcast({
              type: "web_activity",
              phase: "end",
              id,
              tool: toolName,
              url: cached?.url ?? "",
              ...(cached?.query ? { query: cached.query } : {}),
              label: cached?.label ?? "",
              ok: !event?.isError,
              source: "chat",
            });
          }
        }
      }
    });
  }
  pi.on("session_start", (_event, ctx) => {
    ctxRef = ctx;
    loadGoalForSession(ctx);
    tagLegacyJobs(ctx);
    syncTodosFromSession(ctx);
    publishTodos();
    permissionMode = permissionFromSession(ctx) ?? "full";
    publishPermission();
    const addr = lanAddress();
    console.log(`pi-remote: http://localhost:${PORT}/  (phone: http://${addr}:${PORT}/)`);
  });
  pi.on("session_shutdown", (event: any) => {
    // Embedded terminals are tied to this bridge instance; always release their
    // pseudo-console processes, including across an extension reload.
    killAllTerminals();
    // A remote-control arm never outlives the session that armed it.
    try { if (SHARED.rc?.arm) rcClear("session_shutdown"); } catch { /* ignore */ }
    // A reload swaps this extension instance in place: the background jobs
    // keep running and the next instance finds them in the shared registry.
    if (event && event.reason === "reload") return;
    killAllJobs();
    broadcast({ type: "pi_exit" });
  });

  // ---------- background jobs ----------
  // Long shell commands the user starts from the UI. They run detached from the
  // agent turn, stream their output over SSE, and can be cancelled one by one
  // without aborting whatever pi itself is doing.
  type BgJob = {
    id: string;
    command: string;
    cwd: string;
    sessionFile?: string | null; // session that started the job; shown only in that chat
    shell: string;
    pid?: number;
    startedAt: number;
    endedAt?: number;
    status: "running" | "exited" | "killed" | "error";
    code?: number | null;
    output: string;
    truncated: boolean;
    launcher?: string;
  };
  const jobs: Map<string, BgJob> = SHARED.jobs;
  const JOB_MAX_OUTPUT = 200_000;
  const publicJob = (j: BgJob): BgJob => ({ ...j });
  // Jobs created before session scoping (or restored from an older shared
  // registry after a reload) have no sessionFile: attach them to the session
  // that is active when this instance first sees them, so a new session starts
  // with an empty job log while switching back still shows them.
  function tagLegacyJobs(ctx?: ExtensionContext) {
    const file = ctx?.sessionManager?.getSessionFile?.() ?? null;
    if (!file) return;
    for (const j of jobs.values()) if (!j.sessionFile) j.sessionFile = file;
  }

  function pruneJobs() {
    const done = [...jobs.values()].filter((j) => j.status !== "running").sort((a, b) => (a.endedAt || 0) - (b.endedAt || 0));
    while (jobs.size > 40 && done.length) jobs.delete(done.shift()!.id);
  }

  function startJob(command: string, cwd?: string, opts?: { shell?: "default" | "bash"; launcher?: string }): BgJob {
    const id = "job_" + randomBytes(4).toString("hex");
    const dir = cwd || process.cwd();
    const useBashShell = opts?.shell === "bash";
    const shellName = useBashShell ? "bash" : (process.platform === "win32" ? "cmd" : (process.env.SHELL || "sh").split("/").pop() || "sh");
    const job: BgJob = {
      id, command, cwd: dir,
      sessionFile: ctxRef?.sessionManager.getSessionFile() ?? null,
      shell: shellName, startedAt: Date.now(), status: "running", output: "", truncated: false, launcher: opts?.launcher,
    };
    jobs.set(id, job);
    let pending = "";
    let flushTimer: any = null;
    const flush = () => {
      flushTimer = null;
      if (!pending) return;
      broadcast({ type: "job_output", id, chunk: pending });
      pending = "";
    };
    // StringDecoder keeps multibyte characters split across chunks intact.
    const decOut = new StringDecoder("utf8");
    const decErr = new StringDecoder("utf8");
    const append = (s: string) => {
      if (!s) return;
      if (job.output.length < JOB_MAX_OUTPUT) job.output += s; else job.truncated = true;
      pending += s;
      if (pending.length > 60_000) pending = pending.slice(-60_000);
      if (!flushTimer) flushTimer = setTimeout(flush, 150);
    };
    const finish = (status: BgJob["status"], code: number | null, extra?: string) => {
      if (job.endedAt) return;
      if (extra) job.output += (job.output ? "\n" : "") + extra;
      flush();
      job.status = status;
      job.code = code;
      job.endedAt = Date.now();
      broadcast({ type: "job_exited", id, code, status, endedAt: job.endedAt, output: job.output });
      pruneJobs();
    };
    let child: any;
    try {
      if (useBashShell) {
        // Match pi's own bash tool: on Windows this usually means Git Bash
        // (which may need the command passed through PI_BASH_COMMAND), on
        // Unix bash -c.
        const cfg = getShellConfig();
        const transport = cfg.commandTransport || "argv";
        const env: NodeJS.ProcessEnv = { ...process.env };
        const args = [...cfg.args];
        if (transport === "env") env[SHELL_COMMAND_ENV_VAR] = command;
        else if (transport === "argv") args.push(command);
        child = spawn(cfg.shell, args, {
          cwd: dir, windowsHide: true, detached: process.platform !== "win32", env,
          stdio: transport === "stdin" ? ["pipe", "pipe", "pipe"] : ["ignore", "pipe", "pipe"],
        });
        if (transport === "stdin") {
          child.stdin?.on("error", () => {});
          child.stdin?.end(command);
        }
      } else {
        // detached on POSIX so the whole process group can be killed later;
        // on Windows taskkill /T does the same job.
        child = spawn(command, { shell: true, cwd: dir, windowsHide: true, detached: process.platform !== "win32", env: process.env });
      }
    } catch (e: any) {
      // job_started must go out before job_exited, or clients see an exit for
      // a job they never got the command for.
      broadcast({ type: "job_started", job: publicJob(job) });
      finish("error", null, String(e?.message ?? e));
      return job;
    }
    job.pid = child.pid;
    child.stdout?.on("data", (c: Buffer) => append(decOut.write(c)));
    child.stderr?.on("data", (c: Buffer) => append(decErr.write(c)));
    child.on("close", () => append(decOut.end() + decErr.end()));
    child.on("error", (e: any) => finish("error", null, String(e?.message ?? e)));
    child.on("close", (code: number | null) => finish("exited", code));
    broadcast({ type: "job_started", job: publicJob(job) });
    return job;
  }

  function killJob(id: string): boolean {
    const job = jobs.get(id);
    if (!job || job.status !== "running") return false;
    const pid = job.pid;
    if (pid) {
      try {
        if (process.platform === "win32") {
          spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
        } else {
          try { process.kill(-pid, "SIGKILL"); } catch { process.kill(pid, "SIGKILL"); }
        }
      } catch { /* already gone */ }
    }
    job.status = "killed";
    job.code = null;
    job.endedAt = Date.now();
    broadcast({ type: "job_exited", id, code: null, status: "killed", endedAt: job.endedAt, output: job.output });
    pruneJobs();
    return true;
  }

  function killAllJobs() {
    for (const j of [...jobs.values()]) if (j.status === "running") killJob(j.id);
  }

  function clearLocalJobs(sessionFile?: string): string[] {
    const removed: string[] = [];
    const hasFilter = sessionFile !== undefined;
    const want = String(sessionFile || "").replace(/\\/g, "/").toLowerCase();
    for (const j of [...jobs.values()]) {
      if (j.status === "running") continue;
      if (hasFilter && String(j.sessionFile || "").replace(/\\/g, "/").toLowerCase() !== want) continue;
      jobs.delete(j.id);
      removed.push(j.id);
    }
    if (removed.length) broadcast({ type: "job_cleared", ids: removed });
    return removed;
  }

  // ---------- custom .cmd launchers ----------
  // The Extensions dialog lists .cmd/.bat files from this folder and offers a
  // checkbox per file. Ticking starts the file as a normal background job (so
  // output, reload survival and tree-kill come for free); unticking stops only
  // the job that was started for that file.
  function launchersDir(): string {
    try { mkdirSync(LAUNCHERS_DIR, { recursive: true }); } catch { /* read-only home */ }
    return LAUNCHERS_DIR;
  }

  function cleanLauncherName(raw: string): string | null {
    let name = basename(String(raw || "").trim());
    name = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/g, "");
    if (!name || !/\.(cmd|bat)$/i.test(name)) return null;
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)) return null;
    return name;
  }

  function launcherPath(name: string): string | null {
    const clean = cleanLauncherName(name);
    if (!clean) return null;
    const full = join(LAUNCHERS_DIR, clean);
    try {
      if (!existsSync(full) || !statSync(full).isFile()) return null;
    } catch { return null; }
    return full;
  }

  function runningLauncher(full: string, all?: any[]): any | undefined {
    const source = all || jobs.values();
    for (const j of source) {
      if (j && j.status === "running" && j.launcher === full) return j;
    }
    return undefined;
  }

  function launchersState(all?: any[]) {
    const dir = launchersDir();
    let names: string[] = [];
    try {
      names = readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isFile() && /\.(cmd|bat)$/i.test(e.name))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
    } catch { /* missing or unreadable */ }
    const launchers = names.map((name) => {
      const path = join(dir, name);
      const job = runningLauncher(path, all);
      return {
        name,
        path,
        running: !!job,
        jobId: job ? job.id : null,
        pid: job ? (job.pid ?? null) : null,
        startedAt: job ? job.startedAt : null,
      };
    });
    return { dir, launchers };
  }

  function startLauncher(nameRaw: string) {
    const name = cleanLauncherName(nameRaw);
    const full = name ? launcherPath(name) : null;
    if (!name || !full) return { ok: false, error: "Launcher not found" };
    const already = runningLauncher(full);
    if (already) return { ok: true, alreadyRunning: true, name, job: publicJob(already) };
    // `call` lets cmd run a quoted .cmd/.bat path that contains spaces.
    const job = startJob(`call "${full}"`, dirname(full), { launcher: full });
    return { ok: true, name, job: publicJob(job) };
  }

  function stopLauncher(nameRaw: string) {
    const name = cleanLauncherName(nameRaw);
    const full = name ? launcherPath(name) : null;
    if (!name || !full) return { ok: false, error: "Launcher not found" };
    let killed = 0;
    for (const j of [...jobs.values()]) {
      if (j.status === "running" && j.launcher === full && killJob(j.id)) killed++;
    }
    return { ok: true, name, killed };
  }

  function addLauncher(nameRaw: string, dataRaw: unknown) {
    const name = cleanLauncherName(nameRaw);
    if (!name) return { ok: false, error: "Use a valid .cmd or .bat filename" };
    const buffer = Buffer.from(String(dataRaw || ""), "base64");
    if (!buffer.length) return { ok: false, error: "File is empty" };
    if (buffer.length > 2 * 1024 * 1024) return { ok: false, error: "File is larger than 2 MB" };
    const dir = launchersDir();
    const target = join(dir, name);
    if (existsSync(target)) return { ok: false, error: "A launcher with that name already exists" };
    try {
      writeFileSync(target, buffer, { flag: "wx" });
      return { ok: true, name, path: target };
    } catch (e: any) {
      return { ok: false, error: String(e?.message ?? e) };
    }
  }

  // ---------- ongoing goal (the goal guide loop) ----------
  // A goal the user sets (from the phone, the + menu, /goal, or the goal bar).
  // While it is active the bridge keeps the agent working on it: every time a
  // run settles without the goal being marked complete, a continuation prompt
  // is sent. The agent ends the loop by calling the goal_complete tool, or
  // hands control back with goal_blocked when it needs the user. A hard cap on
  // automatic continuations (maxTurns) pauses the goal instead of looping.
  const GOAL_DIR = join(AGENT_DIR, "pi-remote-goals");
  function goalFileFor(ctx: any): string | null {
    try {
      const file = ctx?.sessionManager?.getSessionFile?.();
      if (!file) return null;
      const key = createHash("sha256").update(resolve(file)).digest("hex").slice(0, 16);
      return join(GOAL_DIR, key + ".json");
    } catch { return null; }
  }
  type Goal = {
    text: string;
    paused: boolean;
    achieved: boolean;
    createdAt?: number;
    achievedAt?: number;
    turns: number;
    maxTurns: number;
    summary?: string;
    blocked?: string;
  };
  const DEFAULT_GOAL_MAX_TURNS = 40;
  const defaultGoal = (): Goal => ({
    text: "",
    paused: false,
    achieved: false,
    turns: 0,
    maxTurns: Number(process.env.PI_REMOTE_GOAL_MAX_TURNS || DEFAULT_GOAL_MAX_TURNS) || DEFAULT_GOAL_MAX_TURNS,
  });
  let goal: Goal = defaultGoal();
  function loadGoalForSession(ctx: any) {
    const next = defaultGoal();
    try {
      const readGoal = (path: string): any => {
        try {
          const raw = JSON.parse(readFileSync(path, "utf-8"));
          return raw && typeof raw === "object" ? raw : null;
        } catch { return null; }
      };
      const file = goalFileFor(ctx);
      let raw = file ? readGoal(file) : null;
      if (!raw && file && !MULTI_SESSION_CHILD) {
        // Migrate the old bridge-global goal once into the interactive
        // session. New chats/workers no longer inherit another session's goal.
        const legacy = join(AGENT_DIR, "pi-remote-goal.json");
        raw = readGoal(legacy);
        if (raw && raw.text) {
          const migrated = { ...next, ...raw, maxTurns: next.maxTurns };
          try { mkdirSync(GOAL_DIR, { recursive: true }); writeFileSync(file, JSON.stringify(migrated, null, 2)); } catch { /* best effort */ }
          try { unlinkSync(legacy); } catch { /* best effort */ }
          raw = migrated;
        }
      }
      goal = raw ? { ...next, ...raw, maxTurns: next.maxTurns } : next;
    } catch {
      goal = next;
    }
  }
  let goalTimer: any = null;
  const publicGoal = () => ({
    text: goal.text,
    paused: goal.paused,
    achieved: goal.achieved,
    createdAt: goal.createdAt ?? null,
    achievedAt: goal.achievedAt ?? null,
    turns: goal.turns,
    maxTurns: goal.maxTurns,
    summary: goal.summary || "",
    blocked: goal.blocked || "",
  });
  const goalActive = () => !!goal.text && !goal.paused && !goal.achieved;
  function announceGoal() {
    const file = goalFileFor(ctxRef);
    if (file) {
      try {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify(goal, null, 2));
      } catch { /* best effort */ }
    }
    broadcast({ type: "goal_changed", goal: publicGoal() });
  }
  function setGoal(text: string) {
    const t = String(text || "").trim();
    clearTimeout(goalTimer); goalTimer = null;
    goal = { text: t, paused: false, achieved: false, turns: 0, maxTurns: goal.maxTurns, createdAt: t ? Date.now() : undefined };
    announceGoal();
  }
  function pauseGoal(paused: boolean) {
    if (!goal.text || goal.achieved) return;
    goal.paused = !!paused;
    goal.blocked = "";
    if (!goal.paused) goal.turns = 0;
    announceGoal();
  }
  function clearGoal() {
    clearTimeout(goalTimer); goalTimer = null;
    goal = { text: "", paused: false, achieved: false, turns: 0, maxTurns: goal.maxTurns };
    announceGoal();
  }
  function completeGoal(summary: string) {
    clearTimeout(goalTimer); goalTimer = null;
    goal.achieved = true;
    goal.achievedAt = Date.now();
    goal.summary = summary;
    announceGoal();
  }
  function blockGoal(reason: string) {
    clearTimeout(goalTimer); goalTimer = null;
    goal.paused = true;
    goal.blocked = reason;
    announceGoal();
  }

  // Tools the model uses to close the loop. Registered once at load; while no
  // goal is set they just say so.
  try {
    const anyPi = pi as any;
    if (typeof anyPi.registerTool === "function") {
      anyPi.registerTool({
        name: "background_job",
        label: "Background job",
        description:
          "Start a shell command as a background job and return immediately. The command keeps running after this turn, streams into the user's Environment background jobs card, and can be stopped there. Use this tool instead of bash with nohup or a trailing & whenever the user asks for a background task, dev server, watcher, or other long-running command.",
        promptSnippet: "Start a shell command in the background so it keeps running and appears in the Environment Background jobs card",
        promptGuidelines: [
          "When the user asks you to run something in the background, start a dev server, watcher, or other long-running command, call background_job instead of running it through bash with nohup or a trailing &.",
          "background_job returns immediately with a job id. Do not wait for the command to finish in the same tool call; check its result later with bash or a file read when needed.",
        ],
        parameters: {
          type: "object",
          properties: {
            command: { type: "string", description: "Shell command to run in the background." },
            cwd: { type: "string", description: "Optional working directory; defaults to the current workspace." },
          },
          required: ["command"],
          additionalProperties: false,
        },
        async execute(_toolCallId: string, params: any, _signal: any, _onUpdate: any, toolCtx: any) {
          const command = String((params && params.command) || "").trim();
          if (!command) throw new Error("background_job requires a command");
          const dir = (params && params.cwd ? String(params.cwd).trim() : "") || (toolCtx && toolCtx.cwd) || undefined;
          const job = startJob(command, dir, { shell: "bash" });
          return {
            content: [{ type: "text", text: "Started background job " + job.id + (job.pid ? " (pid " + job.pid + ")" : "") + ". It is visible in the Environment background jobs card and keeps running after this turn." }],
            details: { job: publicJob(job) },
          };
        },
      });
      anyPi.registerTool({
        name: "goal_complete",
        label: "Goal complete",
        description:
          "Mark the user's ongoing goal as achieved. Only call this when the whole goal is done and verified, not when a step is merely finished.",
        promptSnippet: "Mark the ongoing goal as achieved once it is fully done and verified",
        promptGuidelines: [
          "When an ongoing goal is active, keep working on it until it is achieved, then call goal_complete with a short summary of what was done.",
          "If an ongoing goal cannot continue without a decision or information from the user, call goal_blocked with the reason instead of guessing.",
        ],
        parameters: {
          type: "object",
          properties: { summary: { type: "string", description: "Short summary of what was achieved." } },
          additionalProperties: false,
        },
        async execute(_toolCallId: string, params: any) {
          if (!goal.text) return { content: [{ type: "text", text: "No ongoing goal is set." }], details: {} };
          const summary = String((params && params.summary) || "").trim();
          completeGoal(summary);
          return {
            content: [{ type: "text", text: "Goal marked as achieved; the goal loop has stopped." }],
            details: { goal: publicGoal() },
          };
        },
      });
      anyPi.registerTool({
        name: "goal_blocked",
        label: "Goal blocked",
        description:
          "Pause the user's ongoing goal and hand control back when it cannot continue without an answer or decision from the user.",
        parameters: {
          type: "object",
          properties: { reason: { type: "string", description: "What is needed from the user to continue." } },
          required: ["reason"],
          additionalProperties: false,
        },
        async execute(_toolCallId: string, params: any) {
          if (!goal.text) return { content: [{ type: "text", text: "No ongoing goal is set." }], details: {} };
          const reason = String((params && params.reason) || "needs user input").trim();
          blockGoal(reason);
          return {
            content: [{ type: "text", text: "Goal paused (blocked): " + reason }],
            details: { goal: publicGoal() },
          };
        },
      });
      anyPi.registerTool({
        name: "todo_write",
        label: "Update To-dos",
        description:
          "Create or replace the To-dos checklist for this session. Use it for complicated tasks with several steps so the user can see the plan and progress. Send the complete list on every call; statuses are pending, in_progress, and completed. This updates the To-dos panel in the Appello web UI.",
        promptSnippet: "Create and update a To-dos checklist for complicated multi-step work",
        promptGuidelines: [
          "Use todo_write for complicated tasks that require several distinct steps, so the user can see the plan and progress. Skip it for simple one-step requests.",
          "When using todo_write, send the complete list, keep at most one item in_progress, and mark an item completed only after the work is done and verified.",
          "If the plan changes, call todo_write again with the revised full list; pass an empty list to clear it.",
        ],
        executionMode: "sequential",
        parameters: {
          type: "object",
          properties: {
            todos: {
              type: "array",
              description: "The complete To-dos list, in display order.",
              items: {
                type: "object",
                properties: {
                  content: { type: "string", description: "What this step is." },
                  status: {
                    type: "string",
                    enum: ["pending", "in_progress", "completed"],
                    description: "Current status of the step.",
                  },
                },
                required: ["content", "status"],
                additionalProperties: false,
              },
            },
          },
          required: ["todos"],
          additionalProperties: false,
        },
        async execute(_toolCallId: string, params: any) {
          if (!params || !Array.isArray(params.todos)) {
            throw new Error("todo_write requires a todos array");
          }
          if (params.todos.length > 100) {
            throw new Error("todo_write accepts at most 100 items");
          }
          for (const item of params.todos) {
            if (!item || typeof item.content !== "string" || !item.content.trim()) {
              throw new Error("Each todo needs non-empty content");
            }
            if (!["pending", "in_progress", "completed"].includes(String(item.status || ""))) {
              throw new Error("Each todo status must be pending, in_progress, or completed");
            }
          }
          todos = normalizeTodos(params.todos);
          try {
            (pi as any).appendEntry?.(TODO_CUSTOM_TYPE, { todos: publicTodos() });
          } catch { /* keep the in-memory list if persistence is unavailable */ }
          publishTodos();
          const done = todos.filter((t) => t.status === "completed").length;
          const active = todos.filter((t) => t.status === "in_progress").length;
          return {
            content: [{
              type: "text",
              text: "To-dos updated: " + done + "/" + todos.length + " completed" +
                (active ? " (" + active + " in progress)" : "") + ".",
            }],
            details: { todos: publicTodos() },
          };
        },
      });
    }
  } catch { /* host without registerTool */ }

  // ---------- remote-control tools ----------
  // Every rc_* tool is one round trip to the desktop app: rcCallTool checks the
  // arm, asks the user first for risky actions, queues the command through the
  // bridge and waits for the shell to report the result.
  try {
    const rcPi = pi as any;
    if (typeof rcPi.registerTool === "function") {
      const RC_COORD_GUIDES = [
        "rc_* tools drive the user's mouse, keyboard and clipboard. They only run while the user has armed remote control from the monitor button in the chat bar; when a tool reports remote control is OFF, stop and ask the user to arm it.",
        "Coordinates are native physical pixels of the captured monitor exactly as returned by rc_screen_capture. Call rc_screen_capture first and act on what you see.",
      ];
      const rcTool = (name: string, label: string, description: string, parameters: any, snippet: string) => {
        rcPi.registerTool({
          name,
          label,
          description,
          promptSnippet: snippet,
          promptGuidelines: RC_COORD_GUIDES,
          parameters,
          async execute(_toolCallId: string, params: any) {
            return rcCallTool(name, params);
          },
        });
      };
      rcTool(
        "rc_screen_capture",
        "Remote screen capture",
        "Capture a screenshot of a monitor on the user's desktop (primary monitor by default). Returns the image, its native pixel size, monitor list and cursor position; coordinates for the mouse tools are native physical pixels of the captured monitor as returned here, so capture first and act second.",
        {
          type: "object",
          properties: {
            monitor: { type: "number", description: "Monitor index (0 = primary). Defaults to the primary monitor." },
            format: { type: "string", enum: ["jpeg", "png"], description: "Image format, jpeg by default." },
            quality: { type: "number", description: "JPEG quality 1-100 (default 85)." },
            downscale: { type: "number", description: "2 returns a half-size image; reported sizes stay in physical pixels." },
          },
          additionalProperties: false,
        },
        "Screenshot the user's desktop monitor (remote control must be armed)",
      );
      rcTool(
        "rc_mouse_move",
        "Remote mouse move",
        "Move the mouse cursor to native physical pixel coordinates (x, y) of the captured monitor, optionally gliding there over duration_ms. Call rc_screen_capture first to learn the coordinates.",
        {
          type: "object",
          properties: {
            x: { type: "number", description: "Target x in native physical pixels of the captured monitor." },
            y: { type: "number", description: "Target y in native physical pixels of the captured monitor." },
            duration_ms: { type: "number", description: "Glide duration in milliseconds (0 = jump)." },
          },
          required: ["x", "y"],
          additionalProperties: false,
        },
        "Move the user's mouse cursor to x,y (remote control must be armed)",
      );
      rcTool(
        "rc_mouse_click",
        "Remote mouse click",
        "Click a mouse button, optionally first moving to native physical pixel coordinates (x, y). Without x/y the click lands wherever the cursor is now.",
        {
          type: "object",
          properties: {
            x: { type: "number", description: "Optional x in native physical pixels; omit to click in place." },
            y: { type: "number", description: "Optional y in native physical pixels; omit to click in place." },
            button: { type: "string", enum: ["left", "right", "middle"], description: "Mouse button, left by default." },
            count: { type: "number", description: "Number of clicks (1 = single, 2 = double click)." },
          },
          additionalProperties: false,
        },
        "Click the mouse at x,y on the user's desktop (remote control must be armed)",
      );
      rcTool(
        "rc_mouse_drag",
        "Remote mouse drag",
        "Press a mouse button at from {x, y}, drag to to {x, y} and release. Coordinates are native physical pixels of the captured monitor. Use for selecting text, moving windows and sliders.",
        {
          type: "object",
          properties: {
            from: {
              type: "object",
              properties: { x: { type: "number", description: "Start x in native physical pixels." }, y: { type: "number", description: "Start y in native physical pixels." } },
              required: ["x", "y"],
              additionalProperties: false,
            },
            to: {
              type: "object",
              properties: { x: { type: "number", description: "End x in native physical pixels." }, y: { type: "number", description: "End y in native physical pixels." } },
              required: ["x", "y"],
              additionalProperties: false,
            },
            button: { type: "string", enum: ["left", "right", "middle"], description: "Mouse button, left by default." },
            steps: { type: "number", description: "Interpolation steps for the drag path." },
          },
          required: ["from", "to"],
          additionalProperties: false,
        },
        "Drag the mouse from one point to another on the user's desktop (remote control must be armed)",
      );
      rcTool(
        "rc_mouse_scroll",
        "Remote mouse scroll",
        "Scroll the mouse wheel by delta_lines at the cursor, or at native physical pixel coordinates (x, y) when given. Positive scrolls up/right, negative scrolls down/left.",
        {
          type: "object",
          properties: {
            x: { type: "number", description: "Optional x in native physical pixels to move to before scrolling." },
            y: { type: "number", description: "Optional y in native physical pixels to move to before scrolling." },
            delta_lines: { type: "number", description: "Wheel notches: positive scrolls up, negative scrolls down." },
            horizontal: { type: "boolean", description: "Scroll sideways instead of vertically." },
          },
          required: ["delta_lines"],
          additionalProperties: false,
        },
        "Scroll the mouse wheel on the user's desktop (remote control must be armed)",
      );
      rcTool(
        "rc_keyboard_type",
        "Remote keyboard type",
        "Type text into whatever currently has keyboard focus on the user's desktop, one character at a time (unicode aware). Click the target field first with rc_mouse_click.",
        {
          type: "object",
          properties: {
            text: { type: "string", description: "Text to type." },
            interval_ms: { type: "number", description: "Delay between characters in milliseconds." },
          },
          required: ["text"],
          additionalProperties: false,
        },
        "Type text on the user's desktop (remote control must be armed)",
      );
      rcTool(
        "rc_keyboard_key",
        "Remote keyboard key",
        "Press a key or key combination in combo form, for example ctrl+shift+s, enter, alt+tab or f5. Modifiers: ctrl, alt, shift, win.",
        {
          type: "object",
          properties: {
            combo: { type: "string", description: "Key combo such as ctrl+c, enter, alt+f4, ctrl+shift+s." },
          },
          required: ["combo"],
          additionalProperties: false,
        },
        "Press a key or key combo on the user's desktop (remote control must be armed)",
      );
      rcTool(
        "rc_clipboard_get",
        "Remote clipboard read",
        "Read the text currently on the user's clipboard. The user is asked to confirm before the clipboard is read.",
        { type: "object", properties: {}, additionalProperties: false },
        "Read the text on the user's clipboard (remote control must be armed)",
      );
      rcTool(
        "rc_clipboard_set",
        "Remote clipboard write",
        "Replace the user's clipboard text, for example before asking them to paste it somewhere.",
        {
          type: "object",
          properties: { text: { type: "string", description: "Text to put on the clipboard." } },
          required: ["text"],
          additionalProperties: false,
        },
        "Put text on the user's clipboard (remote control must be armed)",
      );
    }
  } catch { /* host without registerTool */ }

  function goalContinuationPrompt(): string {
    return (
      "Ongoing goal: " + goal.text + "\n\n" +
      "Keep working toward this goal until it is achieved. Check the current state, do the next concrete step, and verify the result. " +
      "When the goal is fully achieved, call the goal_complete tool with a short summary. " +
      "If you cannot continue without a decision or information from the user, call goal_blocked instead of guessing."
    );
  }

  // Remote control is a per-turn grant: the moment the run settles the arm is
  // dropped, so a finished agent can never keep driving the user PC.
  pi.on("agent_settled", () => {
    try { if (SHARED.rc?.arm) rcClear("agent_end"); } catch { /* ignore */ }
  });

  // reload() refuses to run mid-response, so a teamwork flip that arrives while
  // the agent is busy waits here for the run to settle.
  pi.on("agent_settled", (_event: any, _ctx: any) => {
    if (teamworkReloadPending) flushTeamworkReload();
  });

  // The loop: when a run settles (truly idle, after retries/compaction/follow-ups)
  // and a goal is still active, queue the next continuation turn.
  pi.on("agent_settled", (event: any, _ctx: any) => {
    if (event && event.aborted) return; // the user stopped this turn on purpose
    if (!goalActive()) return;
    if (goal.turns >= goal.maxTurns) {
      goal.paused = true;
      goal.blocked = "auto-continue limit reached (" + goal.maxTurns + " turns)";
      announceGoal();
      return;
    }
    goal.turns += 1;
    announceGoal();
    const prompt = goalContinuationPrompt();
    // Sending from agent_settled is deferred until all settled handlers finish.
    clearTimeout(goalTimer);
    goalTimer = setTimeout(() => {
      goalTimer = null;
      if (!goalActive()) return;
      try { Promise.resolve(pi.sendUserMessage(prompt, { expandPromptTemplates: false })).catch(() => {}); } catch { /* ignore */ }
    }, 250);
  });

  // ---------- Agent teamwork: reload after the settings edit ----------
  let teamworkReloadPending = false;
  let teamworkReloadTimer: any = null;

  function reloadExtensions(attempt = 1) {
    const retry = (e: any) => {
      // Still streaming/compacting: try again shortly.
      if (attempt < 20) teamworkReloadTimer = setTimeout(() => reloadExtensions(attempt + 1), 1500);
      else {
        // The agent never settled within the retry window. Queue the reload as
        // a command message so it runs at the next turn boundary instead of
        // being silently dropped (the packages are already written to disk).
        broadcast({ type: "teamwork_error", message: "reload deferred: agent still busy; queued /remote-reload" });
        try { pi.sendUserMessage("/remote-reload", { expandPromptTemplates: true }); } catch { /* ignore */ }
      }
    };
    const ctx: any = cmdCtxRef;
    if (ctx && typeof ctx.reload === "function") {
      try {
        Promise.resolve(ctx.reload()).catch(retry);
      } catch (e) {
        retry(e);
      }
      return;
    }
    // No /remote-* command has run yet, so there is no command context to call
    // reload() on: ask pi to run the helper command, which gets one.
    try {
      pi.sendUserMessage("/remote-reload", { expandPromptTemplates: true });
    } catch (e) {
      broadcast({ type: "teamwork_error", message: String((e as any)?.message ?? e) });
    }
  }

  function flushTeamworkReload() {
    if (!teamworkReloadPending) return;
    teamworkReloadPending = false;
    clearTimeout(teamworkReloadTimer);
    teamworkReloadTimer = setTimeout(() => reloadExtensions(), 250);
  }

  function scheduleTeamworkReload() {
    teamworkReloadPending = true;
    if (ctxRef && !ctxRef.isIdle()) return; // agent_settled flushes it
    flushTeamworkReload();
  }

  // ---------- automation tasks (scheduled agent runs) ----------
  // Each task owns a stable pi session id (reused on every run) and executes
  // through a headless child pi process in its linked workspace, so scheduled
  // work never hijacks or switches the interactive TUI session.
  type AutomationTask = {
    id: string;
    name: string;
    instruction: string;
    workspace: string;
    sessionMode: "reuse" | "new";
    sessionId?: string | null;
    // Pinned at creation from the creating chat's model so scheduled runs stay
    // deterministic no matter which chat is active when they fire.
    model?: { provider: string; id: string } | null;
    repeat: "once" | "daily" | "weekdays" | "weekly";
    date?: string;
    time: string;
    weekday?: number;
    timezone: string;
    status: "enabled" | "paused" | "ended";
    createdAt: number;
    updatedAt: number;
    nextRunAt?: number | null;
    lastRunAt?: number | null;
    lastStatus?: string;
    lastError?: string;
    lastDurationMs?: number;
    runCount: number;
  };
  const AUTOMATIONS_FILE = join(AGENT_DIR, "automations.json");
  const AUTOMATION_TICK_MS = 15000;
  // Deep web research runs can legitimately take longer than the original
  // 30-minute watchdog. Default to 90 minutes; a deployment can override with
  // APPELLO_AUTOMATION_TIMEOUT_MINUTES without editing the extension.
  const AUTOMATION_RUN_TIMEOUT_MINUTES = (() => {
    const n = Number(process.env.APPELLO_AUTOMATION_TIMEOUT_MINUTES);
    return Number.isFinite(n) && n > 0 ? Math.min(24 * 60, Math.floor(n)) : 90;
  })();
  const AUTOMATION_RUN_TIMEOUT_MS = AUTOMATION_RUN_TIMEOUT_MINUTES * 60 * 1000;
  const automationRunning: Set<string> = (SHARED.automationRunning ??= new Set());
  let automationTasks: AutomationTask[] = [];

  function automationTzValid(tz: string): boolean {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
      return true;
    } catch {
      return false;
    }
  }
  function localPartsInTz(ms: number, tz: string) {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    const out: Record<string, string> = {};
    for (const p of fmt.formatToParts(new Date(ms))) if (p.type !== "literal") out[p.type] = p.value;
    return {
      year: Number(out.year), month: Number(out.month), day: Number(out.day),
      hour: Number(out.hour), minute: Number(out.minute), second: Number(out.second),
    };
  }
  function tzOffsetMs(ms: number, tz: string): number {
    const p = localPartsInTz(ms, tz);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  }
  function zonedTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, tz: string): number {
    const target = Date.UTC(year, month - 1, day, hour, minute, 0);
    let guess = target;
    for (let i = 0; i < 3; i++) {
      const next = target - tzOffsetMs(guess, tz);
      if (next === guess) break;
      guess = next;
    }
    return guess;
  }
  function computeNextRun(task: AutomationTask, fromMs: number): number | null {
    const tz = task.timezone || "UTC";
    if (!automationTzValid(tz)) return null;
    const hm = /^(\d{2}):(\d{2})$/.exec(String(task.time || ""));
    if (!hm) return null;
    const hour = Number(hm[1]), minute = Number(hm[2]);
    if (task.repeat === "once") {
      const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(task.date || ""));
      if (!dm) return null;
      const target = zonedTimeToUtc(Number(dm[1]), Number(dm[2]), Number(dm[3]), hour, minute, tz);
      return target > fromMs ? target : null;
    }
    const nowLocal = localPartsInTz(fromMs, tz);
    const base = Date.UTC(nowLocal.year, nowLocal.month - 1, nowLocal.day);
    for (let offset = 0; offset < 370; offset++) {
      const d = new Date(base + offset * 86400000);
      const dow = d.getUTCDay();
      if (task.repeat === "weekdays" && (dow === 0 || dow === 6)) continue;
      if (task.repeat === "weekly" && dow !== Number(task.weekday ?? 5)) continue;
      const target = zonedTimeToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), hour, minute, tz);
      if (target > fromMs) return target;
    }
    return null;
  }
  const publicAutomation = (t: AutomationTask) => ({ ...t, running: automationRunning.has(t.id) });
  const publicAutomations = () => automationTasks.map(publicAutomation);

  function saveAutomations() {
    try {
      mkdirSync(dirname(AUTOMATIONS_FILE), { recursive: true });
      writeFileSync(AUTOMATIONS_FILE, JSON.stringify({ version: 1, tasks: automationTasks }, null, 2));
    } catch { /* best effort */ }
  }
  function broadcastAutomations() {
    broadcast({ type: "automations_changed", automations: publicAutomations() });
  }
  function loadAutomations() {
    try {
      const raw = JSON.parse(readFileSync(AUTOMATIONS_FILE, "utf-8"));
      const list = Array.isArray(raw) ? raw : Array.isArray(raw?.tasks) ? raw.tasks : [];
      automationTasks = [];
      for (const x of list) {
        if (!x || !x.id) continue;
        const repeat = ["once", "daily", "weekdays", "weekly"].includes(x.repeat) ? x.repeat : "once";
        const status = ["enabled", "paused", "ended"].includes(x.status) ? x.status : "paused";
        const t: AutomationTask = {
          id: String(x.id),
          name: String(x.name || "Automation"),
          instruction: String(x.instruction || ""),
          workspace: String(x.workspace || ""),
          sessionMode: x.sessionMode === "new" ? "new" : "reuse",
          sessionId: x.sessionId ? String(x.sessionId) : null,
          model: x.model && typeof x.model === "object" && x.model.provider && x.model.id
            ? { provider: String(x.model.provider), id: String(x.model.id) } : null,
          repeat, date: String(x.date || ""), time: String(x.time || "09:00"),
          weekday: Number.isFinite(Number(x.weekday)) ? Number(x.weekday) : 5,
          timezone: String(x.timezone || "UTC"), status,
          createdAt: Number(x.createdAt) || Date.now(),
          updatedAt: Number(x.updatedAt) || Date.now(),
          nextRunAt: typeof x.nextRunAt === "number" ? x.nextRunAt : null,
          lastRunAt: typeof x.lastRunAt === "number" ? x.lastRunAt : null,
          lastStatus: String(x.lastStatus || ""),
          lastError: String(x.lastError || ""),
          lastDurationMs: Number(x.lastDurationMs) || 0,
          runCount: Number(x.runCount) || 0,
        };
        if (t.lastStatus === "running" && !automationRunning.has(t.id)) {
          t.lastStatus = "error";
          t.lastError = "Interrupted before completion";
          if (t.repeat === "once" && t.status === "enabled") { t.status = "ended"; t.nextRunAt = null; }
        }
        automationTasks.push(t);
      }
    } catch { automationTasks = []; }
  }

  function buildAutomation(input: any, existing?: AutomationTask): AutomationTask {
    const src = input && typeof input === "object" ? input : {};
    const pick = (key: string, fallback: any) => (src[key] !== undefined ? src[key] : fallback);
    const name = String(pick("name", existing?.name ?? "")).trim();
    const instruction = String(pick("instruction", existing?.instruction ?? "")).trim();
    const repeat = String(pick("repeat", existing?.repeat ?? "once"));
    const date = String(pick("date", existing?.date ?? "")).trim();
    const time = String(pick("time", existing?.time ?? "09:00")).trim();
    const weekdayRaw = Number(pick("weekday", existing?.weekday ?? 5));
    const weekday = Number.isFinite(weekdayRaw) ? Math.max(0, Math.min(6, Math.round(weekdayRaw))) : 5;
    const defaultTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const timezone = String(pick("timezone", existing?.timezone ?? defaultTz)).trim() || "UTC";
    const status = String(pick("status", existing?.status ?? "enabled"));
    const sessionMode = String(pick("sessionMode", existing?.sessionMode ?? "reuse")) === "new" ? "new" : "reuse";
    const workspaceRaw = String(pick("workspace", existing?.workspace ?? "")).trim();
    const workspace = workspaceRaw || ctxRef?.cwd || process.cwd();
    if (!name) throw new Error("Automation task name is required");
    if (name.length > 120) throw new Error("Automation task name is too long (max 120 characters)");
    if (!instruction) throw new Error("Automation task instruction is required");
    if (instruction.length > 12000) throw new Error("Automation task instruction is too long");
    if (!["once", "daily", "weekdays", "weekly"].includes(repeat)) throw new Error("Invalid repeat schedule");
    if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(time)) throw new Error("Time must be HH:MM (24-hour)");
    if (!["enabled", "paused", "ended"].includes(status)) throw new Error("Invalid automation status");
    if (!automationTzValid(timezone)) throw new Error("Invalid time zone: " + timezone);
    if (repeat === "once") {
      const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
      if (!dm) throw new Error("A date is required for a one-time automation (YYYY-MM-DD)");
      const y = Number(dm[1]), mo = Number(dm[2]), da = Number(dm[3]);
      const check = localPartsInTz(zonedTimeToUtc(y, mo, da, 0, 0, timezone), timezone);
      if (check.year !== y || check.month !== mo || check.day !== da) throw new Error("Invalid date: " + date);
    }
    try {
      if (!existsSync(workspace) || !statSync(workspace).isDirectory()) throw new Error("not a directory");
    } catch {
      throw new Error("Workspace folder not found: " + workspace);
    }
    const now = Date.now();
    const task: AutomationTask = existing ? { ...existing } : {
      id: "auto_" + randomBytes(4).toString("hex"),
      name: "", instruction: "", workspace: "", sessionMode: "reuse", sessionId: null, model: null,
      repeat: "once", date: "", time: "09:00", weekday: 5, timezone: "UTC", status: "enabled",
      createdAt: now, updatedAt: now, nextRunAt: null, lastRunAt: null, lastStatus: "", lastError: "", lastDurationMs: 0, runCount: 0,
    };
    if (!existing && !task.model) {
      // Pin the model of the chat that created the task (this extension runs
      // inside that chat's worker, so ctxRef is the creating chat's context).
      try {
        const m: any = ctxRef?.model;
        const id = String(m?.id || "").trim();
        const provider = String(m?.provider || "").trim();
        if (id && provider) task.model = { provider, id };
      } catch { /* leave unpinned; the run resolves its own model */ }
    }
    task.name = name;
    task.instruction = instruction;
    task.workspace = workspace;
    task.sessionMode = sessionMode as "reuse" | "new";
    task.repeat = repeat as AutomationTask["repeat"];
    task.date = repeat === "once" ? date : "";
    task.time = time;
    task.weekday = weekday;
    task.timezone = timezone;
    task.status = status as AutomationTask["status"];
    task.updatedAt = now;
    if (task.status === "enabled") {
      const next = computeNextRun(task, now);
      if (!next) throw new Error(repeat === "once" ? "That date and time are in the past" : "Could not compute the next run time");
      task.nextRunAt = next;
    } else {
      task.nextRunAt = null;
    }
    return task;
  }
  function createAutomationFromInput(input: any): AutomationTask {
    const task = buildAutomation(input);
    automationTasks.push(task);
    saveAutomations();
    broadcastAutomations();
    return task;
  }
  function updateAutomationFromInput(input: any): AutomationTask {
    const id = String((input && input.id) || "");
    const idx = automationTasks.findIndex((t) => t.id === id);
    if (idx < 0) throw new Error("Automation task not found");
    const existing = automationTasks[idx];
    const task = buildAutomation(input, existing);
    task.id = existing.id;
    task.createdAt = existing.createdAt;
    task.runCount = existing.runCount;
    task.lastRunAt = existing.lastRunAt;
    task.lastStatus = existing.lastStatus;
    task.lastError = existing.lastError;
    task.lastDurationMs = existing.lastDurationMs;
    task.sessionId = existing.sessionId;
    automationTasks[idx] = task;
    saveAutomations();
    broadcastAutomations();
    return task;
  }

  // ---------- team templates (reusable pi-crew team configurations) ----------
  // Each template is a saved prompt plus the workspace it should open in. The
  // web UI creates a fresh chat and sends the prompt with the Agent teamwork
  // policy, so a team request always reaches the pi-crew Agent tool.
  type TeamTemplate = {
    id: string;
    name: string;
    description: string;
    workspace: string;
    prompt: string;
    createdAt: number;
    updatedAt: number;
  };
  const TEAM_TEMPLATES_FILE = join(AGENT_DIR, "team-templates.json");
  let teamTemplates: TeamTemplate[] = [];
  const publicTeamTemplates = () =>
    teamTemplates.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).map((t) => ({ ...t }));

  function saveTeamTemplates() {
    try {
      mkdirSync(dirname(TEAM_TEMPLATES_FILE), { recursive: true });
      writeFileSync(TEAM_TEMPLATES_FILE, JSON.stringify({ version: 1, templates: teamTemplates }, null, 2));
    } catch { /* best effort */ }
  }
  function broadcastTeamTemplates() {
    broadcast({ type: "team_templates_changed", templates: publicTeamTemplates() });
  }
  function loadTeamTemplates() {
    try {
      const raw = JSON.parse(readFileSync(TEAM_TEMPLATES_FILE, "utf-8"));
      const list = Array.isArray(raw) ? raw : Array.isArray(raw?.templates) ? raw.templates : [];
      teamTemplates = [];
      for (const x of list) {
        if (!x || !x.id) continue;
        teamTemplates.push({
          id: String(x.id),
          name: String(x.name || "Team template"),
          description: String(x.description || ""),
          workspace: String(x.workspace || ""),
          prompt: String(x.prompt || ""),
          createdAt: Number(x.createdAt) || Date.now(),
          updatedAt: Number(x.updatedAt) || Date.now(),
        });
      }
    } catch { teamTemplates = []; }
  }
  function buildTeamTemplate(input: any, existing?: TeamTemplate): TeamTemplate {
    const src = input && typeof input === "object" ? input : {};
    const pick = (key: string, fallback: any) => (src[key] !== undefined ? src[key] : fallback);
    const name = String(pick("name", existing?.name ?? "")).trim();
    const description = String(pick("description", existing?.description ?? "")).trim();
    const prompt = String(pick("prompt", existing?.prompt ?? "")).trim();
    const workspaceRaw = String(pick("workspace", existing?.workspace ?? "")).trim();
    if (!name) throw new Error("Team template name is required");
    if (name.length > 120) throw new Error("Team template name is too long (max 120 characters)");
    if (description.length > 600) throw new Error("Team template description is too long (max 600 characters)");
    if (!prompt) throw new Error("Team prompt is required");
    if (prompt.length > 50000) throw new Error("Team prompt is too long (max 50000 characters)");
    let workspace = "";
    if (workspaceRaw) {
      workspace = resolve(workspaceRaw);
      try {
        if (!existsSync(workspace) || !statSync(workspace).isDirectory()) throw new Error("not a directory");
      } catch {
        throw new Error("Workspace folder not found: " + workspace);
      }
    }
    const now = Date.now();
    const template: TeamTemplate = existing ? { ...existing } : {
      id: "team_" + randomBytes(4).toString("hex"),
      name: "", description: "", workspace: "", prompt: "",
      createdAt: now, updatedAt: now,
    };
    template.name = name;
    template.description = description;
    template.workspace = workspace;
    template.prompt = prompt;
    template.updatedAt = now;
    return template;
  }
  function createTeamTemplateFromInput(input: any): TeamTemplate {
    const template = buildTeamTemplate(input);
    teamTemplates.push(template);
    saveTeamTemplates();
    broadcastTeamTemplates();
    return template;
  }
  function updateTeamTemplateFromInput(input: any): TeamTemplate {
    const id = String((input && input.id) || "");
    const idx = teamTemplates.findIndex((t) => t.id === id);
    if (idx < 0) throw new Error("Team template not found");
    const existing = teamTemplates[idx];
    const template = buildTeamTemplate(input, existing);
    template.id = existing.id;
    template.createdAt = existing.createdAt;
    teamTemplates[idx] = template;
    saveTeamTemplates();
    broadcastTeamTemplates();
    return template;
  }

  function findPiCliEntry(): string | null {
    const candidates: string[] = [];
    if (process.env.APPELLO_PI_CLI) candidates.push(process.env.APPELLO_PI_CLI);
    try { if (process.argv[1]) candidates.push(process.argv[1]); } catch { /* ignore */ }
    try {
      const releases = join(AGENT_DIR, "install", "releases");
      const versions = readdirSync(releases).sort();
      for (let i = versions.length - 1; i >= 0; i--) {
        candidates.push(join(releases, versions[i], "node_modules", "@earendil-works", "pi-coding-agent", "dist", "bundle", "cli.js"));
      }
    } catch { /* ignore */ }
    for (const c of candidates) {
      try {
        if (!c || !existsSync(c) || !statSync(c).isFile()) continue;
        if (/pi-coding-agent|cli\.js$/i.test(c)) return c;
      } catch { /* ignore */ }
    }
    return null;
  }

  function hostPtyScript(): string {
    return process.env.APPELLO_HOST_PTY_SCRIPT || join(TERMINAL_DIR, "host-pty.mjs");
  }

  // ---------- live multi-chat workers ----------
  // The bridge lives inside the interactive pi process. Switching session there
  // aborts the current turn, so the web UI keeps chat execution in independent
  // pi worker processes instead. Each worker runs the same pi-remote extension
  // on a loopback-only port; this process proxies its SSE stream/commands. That
  // keeps every chat alive (and concurrently generating) when the user clicks
  // another chat.
  const delayP = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const PARENT_ONLY_COMMANDS = new Set([
    "switch_session", "new_session", "delete_session",
    "open_console", "close_console",
    "get_launchers", "launcher_stop",
    // Background jobs live in per-chat worker processes; the hub aggregates
    // them instead of forwarding the request to whichever worker is active.
    "job_list", "job_kill", "job_clear",
    "get_compact_thresholds", "set_compact_threshold",
    // pi-crew state is stored outside the worker's workspace as well; the hub
    // reads it for the selected chat and can see runs even while a worker is
    // starting or streaming.
    "crew_list", "crew_clear",
    "get_automations", "create_automation", "update_automation",
    "delete_automation", "run_automation",
    "get_team_templates", "create_team_template", "update_team_template",
    "delete_team_template",
    "get_workspaces", "add_workspace", "remove_workspace",
    // The folder picker must run on the desktop session, not inside a chat worker.
    "pick_folder",
    // Opening/revealing a clicked path must happen on the desktop host process.
    "open_path",
  ]);

  function parentSessionFile(): string | null {
    try { return ctxRef?.sessionManager?.getSessionFile?.() || null; } catch { return null; }
  }
  function activeSessionFile(): string | null {
    if (MULTI_SESSION_CHILD) return parentSessionFile();
    return SHARED.activeSessionFile || parentSessionFile();
  }
  function fileCwd(file?: string | null): string | null {
    if (!file) return null;
    try {
      const first = readFileSync(file, "utf8").split("\n", 1)[0];
      const header = JSON.parse(first);
      if (typeof header.cwd === "string" && header.cwd) return header.cwd;
    } catch { /* fall through */ }
    return null;
  }
  function activeCrewCwd(): string {
    const file = activeSessionFile();
    if (file) {
      const cwd = fileCwd(file);
      if (cwd) return cwd;
    }
    try { return ctxRef?.cwd || process.cwd(); } catch { return process.cwd(); }
  }
  function selectedCwd(): string {
    const active = activeSessionFile();
    const p = parentSessionFile();
    if (active && p && samePath(active, p)) {
      try { return ctxRef?.cwd || process.cwd(); } catch { return process.cwd(); }
    }
    const worker = active ? WORKERS.get(sessionKey(active)) : null;
    if (worker?.cwd) return worker.cwd;
    return fileCwd(active) || process.cwd();
  }
  function freePort(): Promise<number> {
    return new Promise((resolvePort, rejectPort) => {
      const s = createNetServer();
      s.on("error", rejectPort);
      s.listen(0, "127.0.0.1", () => {
        const addr = s.address();
        const port = typeof addr === "object" && addr ? addr.port : 0;
        s.close(() => port ? resolvePort(port) : rejectPort(new Error("no free port")));
      });
    });
  }
  function workerRequest(worker: any, path: string, method = "GET", body?: string, timeoutMs = 2500): Promise<{ status: number; text: string }> {
    return new Promise((resolveReq, rejectReq) => {
      let settled = false;
      const sep = path.includes("?") ? "&" : "?";
      const req = httpRequest({
        hostname: "127.0.0.1",
        port: worker.port,
        path: path + sep + "token=" + encodeURIComponent(TOKEN),
        method,
        headers: body
          ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
          : undefined,
      }, (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => { text += chunk; });
        res.on("end", () => {
          if (!settled) { settled = true; resolveReq({ status: res.statusCode || 0, text }); }
        });
      });
      req.setTimeout(timeoutMs, () => {
        try { req.destroy(); } catch { /* ignore */ }
        if (!settled) { settled = true; rejectReq(new Error("worker request timed out")); }
      });
      req.on("error", (err) => {
        if (!settled) { settled = true; rejectReq(err); }
      });
      if (body) req.write(body);
      req.end();
    });
  }
  function postWorkerCmd(worker: any, rec: any): void {
    if (!worker?.ready) return;
    void workerRequest(worker, "/cmd", "POST", JSON.stringify(rec), 10000).catch((err) => {
      try { console.error(`pi-remote: chat worker command failed: ${String((err as any)?.message || err)}`); } catch { /* ignore */ }
    });
  }
  function queueWorkerCommand(key: string, rec: any): void {
    if (!key) return;
    let q = PENDING_WORKER_CMDS.get(key);
    if (!q) { q = []; PENDING_WORKER_CMDS.set(key, q); }
    q.push(rec);
  }
  function flushWorkerCommands(key: string, worker: any): void {
    const q = PENDING_WORKER_CMDS.get(key);
    if (!q || !q.length) return;
    PENDING_WORKER_CMDS.delete(key);
    for (const rec of q) postWorkerCmd(worker, rec);
  }
  async function workerActivity(worker: any): Promise<{ busy: boolean; runningJobs: number }> {
    if (!worker?.ready) return { busy: true, runningJobs: 0 };
    try {
      const res = await workerRequest(worker, "/debug", "GET", undefined, 2500);
      if (res.status !== 200) return { busy: true, runningJobs: 0 };
      const data = JSON.parse(res.text || "{}");
      return {
        busy: data.isStreaming === true,
        runningJobs: Math.max(0, Number(data.runningJobs) || 0),
      };
    } catch {
      return { busy: true, runningJobs: 0 };
    }
  }
  async function getWorkerJobs(worker: any): Promise<any[]> {
    try {
      const res = await workerRequest(worker, "/jobs", "GET", undefined, 5000);
      if (res.status !== 200) return [];
      const data = JSON.parse(res.text || "{}");
      return Array.isArray(data.jobs) ? data.jobs.filter((j: any) => j && j.status !== "running") : [];
    } catch { return []; }
  }
  async function restoreWorkerJobs(worker: any, jobs: any[]): Promise<void> {
    if (!jobs.length) return;
    try {
      await workerRequest(worker, "/jobs/import", "POST", JSON.stringify({ jobs }), 5000);
    } catch { /* finished job history is best-effort across a console handoff */ }
  }
  // Every chat worker owns a separate in-memory job table (SHARED.jobs is
  // process-wide). The hub asks each live worker for its jobs and merges them,
  // keeping the last known list for a worker that is briefly unreachable so
  // jobs do not vanish from the UI during a slow request.
  async function workerJobsSnapshot(worker: any): Promise<any[] | null> {
    if (!worker?.ready || worker.stopping) return null;
    try {
      const res = await workerRequest(worker, "/jobs", "GET", undefined, 3000);
      if (res.status !== 200) return null;
      const data = JSON.parse(res.text || "{}");
      if (!Array.isArray(data.jobs)) return null;
      const list = data.jobs.filter((j: any) => j && j.id);
      WORKER_JOB_CACHE.set(worker.port, list);
      return list;
    } catch {
      return WORKER_JOB_CACHE.get(worker.port) || null;
    }
  }
  async function collectAllJobs(): Promise<any[]> {
    const out: any[] = [];
    const seen = new Set<string>();
    const push = (raw: any) => {
      if (!raw || typeof raw !== "object" || !raw.id || seen.has(String(raw.id))) return;
      seen.add(String(raw.id));
      out.push({ ...raw, id: String(raw.id) });
    };
    for (const j of jobs.values()) push(publicJob(j));
    const workers = [...WORKERS.values()].filter((w: any) => w?.ready && !w.stopping);
    const lists = await Promise.all(workers.map((w: any) => workerJobsSnapshot(w)));
    for (const list of lists) if (list) for (const j of list) push(j);
    return out;
  }
  async function postJobsCommandToWorkers(rec: any): Promise<void> {
    const workers = [...WORKERS.values()].filter((w: any) => w?.ready && !w.stopping);
    await Promise.all(workers.map((w: any) =>
      workerRequest(w, "/cmd", "POST", JSON.stringify(rec), 4000).catch(() => null)
    ));
  }
  function scheduleWorkerStream(worker: any): void {
    if (worker.stopping || worker.reconnectTimer) return;
    worker.reconnectTimer = setTimeout(() => {
      worker.reconnectTimer = null;
      if (!worker.stopping) attachWorkerEvents(worker);
    }, 1000);
    try { worker.reconnectTimer.unref?.(); } catch { /* ignore */ }
  }
  function attachWorkerEvents(worker: any): void {
    if (worker.stopping || worker.sseReq || worker.sseRes) return;
    const req = httpRequest({
      hostname: "127.0.0.1",
      port: worker.port,
      path: "/events?token=" + encodeURIComponent(TOKEN) + "&replay=0",
      headers: { Accept: "text/event-stream" },
    }, (res) => {
      worker.sseRes = res;
      res.setEncoding("utf8");
      let buffer = "";
      res.on("data", (chunk: string) => {
        buffer += chunk;
        let at: number;
        while ((at = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, at);
          buffer = buffer.slice(at + 2);
          const data = block.split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart())
            .join("\n");
          if (!data) continue;
          try {
            const event = JSON.parse(data);
            if (event && typeof event === "object" && typeof event.sessionFile === "string" && event.sessionFile && worker.file && !samePath(event.sessionFile, worker.file)) {
              // pi may have resolved --session-id to a fresh file after the
              // worker's first /debug response. Its own event carries the real
              // path; follow it so the hub's active/console state stays in sync.
              const previousFile = worker.file;
              worker.file = event.sessionFile;
              adoptWorkerFile(worker, previousFile);
            }
            if (event && typeof event === "object" && event.sessionFile === undefined && worker.file) {
              event.sessionFile = worker.file;
            }
            broadcastRaw(event);
          } catch { /* ignore malformed line */ }
        }
      });
      const reconnect = () => {
        worker.sseRes = null;
        if (!worker.stopping) scheduleWorkerStream(worker);
      };
      res.on("end", reconnect);
      res.on("error", reconnect);
    });
    req.on("error", () => {
      worker.sseReq = null;
      if (!worker.stopping) scheduleWorkerStream(worker);
    });
    req.on("close", () => {
      worker.sseReq = null;
    });
    req.end();
    worker.sseReq = req;
  }
  function workerExited(worker: any): void {
    if (worker?.port) WORKER_JOB_CACHE.delete(worker.port);
    if (worker.file) {
      const key = sessionKey(worker.file);
      SHARED.busySessions?.delete(key);
      if (WORKERS.get(key) === worker) WORKERS.delete(key);
      if (WORKER_PROMISES.get(key) === worker.promise) WORKER_PROMISES.delete(key);
      if (!worker.stopping && CONSOLE.file && samePath(CONSOLE.file, worker.file) && CONSOLE.state !== "closed") {
        stopConsoleWaitTimer();
        ++CONSOLE.seq;
        CONSOLE.state = "closed";
        CONSOLE.file = null;
        CONSOLE.reason = "";
        CONSOLE.message = "";
        broadcastConsoleState();
        closeHostTerminalStreams();
      }
    }
    if (worker.stopping) return;
    const active = SHARED.activeSessionFile;
    if (worker.file && active && samePath(active, worker.file)) {
      const fallback = parentSessionFile();
      SHARED.activeSessionFile = fallback;
      refreshHostTerminalStreams();
      broadcast({ type: "session_switch_error", file: worker.file, message: "background chat process exited" });
      broadcast({ type: "session_switched", file: fallback, sessionFile: fallback });
    }
  }
  function stopWorker(worker: any): void {
    if (!worker || worker.stopping) return;
    worker.stopping = true;
    worker.ready = false;
    if (worker.port) WORKER_JOB_CACHE.delete(worker.port);
    if (worker.handoffTimer) { clearTimeout(worker.handoffTimer); worker.handoffTimer = null; }
    worker.pendingHandback = false;
    if (worker.reconnectTimer) { clearTimeout(worker.reconnectTimer); worker.reconnectTimer = null; }
    try { worker.sseReq?.destroy(); } catch { /* ignore */ }
    try {
      const pid = worker.child?.pid;
      if (pid && process.platform === "win32") {
        execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      } else {
        worker.child?.kill();
      }
    } catch { /* already gone */ }
    if (worker.file) {
      const key = sessionKey(worker.file);
      SHARED.busySessions?.delete(key);
      if (WORKERS.get(key) === worker) WORKERS.delete(key);
    }
  }
  function stopAllWorkers(): void {
    for (const worker of WORKERS.values()) stopWorker(worker);
    WORKERS.clear();
    WORKER_PROMISES.clear();
  }
  function stopAutomationSessionWorkers(sessionId: string): void {
    if (!sessionId) return;
    const activeBefore = activeSessionFile();
    for (const worker of [...WORKERS.values()]) {
      if (!worker?.file || sessionIdFromFile(worker.file) !== sessionId) continue;
      const activeIsWorker = !!(activeBefore && samePath(activeBefore, worker.file));
      const consoleHere = !!(CONSOLE.file && samePath(CONSOLE.file, worker.file) && CONSOLE.state !== "closed");
      if (consoleHere) {
        stopConsoleWaitTimer();
        ++CONSOLE.seq;
        CONSOLE.state = "closed";
        CONSOLE.file = null;
        CONSOLE.reason = "";
        CONSOLE.message = "";
        broadcastConsoleState();
        closeHostTerminalStreams();
      }
      stopWorker(worker);
      if (activeIsWorker) {
        const fallback = parentSessionFile();
        SHARED.activeSessionFile = fallback;
        refreshHostTerminalStreams();
        broadcast({ type: "session_switch_error", file: worker.file, message: "An automation run started in this chat; use Automations → Watch live to follow it, or open the chat again after the run finishes." });
        broadcast({ type: "session_switched", file: fallback, sessionFile: fallback });
        break;
      }
    }
  }
  async function waitForWorkerReady(worker: any, timeoutMs: number): Promise<void> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (worker.exitCode !== null && worker.exitCode !== undefined) {
        const detail = worker.stderr
          ? ": " + tailText(String(worker.stderr).split(TOKEN).join("[token]"), 500)
          : "";
        throw new Error("background chat exited" + detail);
      }
      try {
        const res = await workerRequest(worker, "/version", "GET", undefined, 1500);
        if (res.status === 200) return;
      } catch { /* not listening yet */ }
      await delayP(250);
    }
    throw new Error("background chat did not start in time");
  }
  async function spawnSessionWorker(opts: { file?: string; sessionId?: string; cwd?: string; mode?: "headless" | "tui"; model?: { provider: string; id: string } | null }): Promise<any> {
    const mode = opts.mode === "tui" ? "tui" : "headless";
    const hostPty = hostPtyScript();
    if (mode === "tui" && !existsSync(hostPty)) {
      throw new Error("Could not locate host-pty.mjs for the pi console: " + hostPty);
    }
    const cli = mode === "headless" ? findPiCliEntry() : null;
    if (mode === "headless" && !cli) throw new Error("Could not locate the pi CLI for background chats");
    const port = await freePort();
    let terminalPort = 0;
    if (mode === "tui") {
      terminalPort = await freePort();
      while (terminalPort === port || terminalPort === HOST_TERMINAL_PORT) terminalPort = await freePort();
    }
    const cwd = opts.cwd || (opts.file ? fileCwd(opts.file) : null) || process.cwd();
    // --session-id resolves the existing session in the worker's cwd and avoids
    // cmd.exe path quoting issues for workspaces whose path contains spaces.
    const sid = opts.file
      ? (sessionIdFromFile(opts.file) || ("appello-" + Date.now().toString(36) + "-" + randomBytes(3).toString("hex")))
      : (opts.sessionId || ("appello-" + Date.now().toString(36) + "-" + randomBytes(3).toString("hex")));
    const env: any = {
      ...process.env,
      PI_REMOTE_PORT: String(port),
      PI_REMOTE_HOST: "127.0.0.1",
      PI_REMOTE_TOKEN: TOKEN,
      PI_REMOTE_WEB: WEB_DIR,
      APPELLO_MULTI_SESSION_CHILD: "1",
      // Where the agent tools find the hub bridge (they POST /rc_request there).
      APPELLO_PARENT_PORT: String(PORT),
    };
    delete env.APPELLO_AUTOMATION_CHILD;
    let child: any;
    // Inherit the requesting chat's model so a fresh session does not fall
    // back to the built-in provider default (e.g. deepseek) when settings.json
    // names a model whose provider has no stored auth.
    const modelArgs: string[] = [];
    if (opts.model?.provider && opts.model?.id) {
      modelArgs.push("--provider", opts.model.provider, "--model", opts.model.id);
    }
    if (mode === "tui") {
      const args = ["--approve", "--session-id", sid, ...modelArgs];
      env.APPELLO_HOST_TERMINAL_FIXED_PORT = String(terminalPort);
      env.APPELLO_PI_ARGS = JSON.stringify(args);
      child = spawn(process.execPath, [hostPty], { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } else {
      // Normal chats stay headless: one pi RPC process, no PTY or TUI. Only the
      // selected chat is promoted to a TUI when its pi console is opened.
      env.APPELLO_HOST_TERMINAL_PORT = "0";
      const args = [cli, "--mode", "rpc", "--approve", "--session-id", sid, ...modelArgs];
      child = spawn(process.execPath, args, { cwd, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    }
    const worker: any = {
      mode, port, terminalPort, cwd, file: opts.file || null, child, ready: false, stopping: false,
      exitCode: null as number | null, stderr: "", reconnectTimer: null,
      pendingHandback: false, handoffTimer: null, transitioning: false, consoleOpen: false,
    };
    if (opts.file) WORKERS.set(sessionKey(opts.file), worker);
    child.stdout?.on("data", () => { /* RPC JSON is unused; the bridge talks over HTTP */ });
    child.stderr?.on("data", (chunk: Buffer) => {
      worker.stderr = (worker.stderr + chunk.toString("utf8")).slice(-8000);
    });
    child.on("error", (err: any) => {
      worker.stderr = (worker.stderr + "\n" + String(err?.message || err)).slice(-8000);
    });
    child.on("exit", (code: number | null) => {
      worker.exitCode = code == null ? 0 : code;
      worker.ready = false;
      workerExited(worker);
    });
    try {
      await waitForWorkerReady(worker, 30000);
      if (!opts.file) {
        const res = await workerRequest(worker, "/debug", "GET", undefined, 5000);
        const data = JSON.parse(res.text || "{}");
        const sessionFile = typeof data.sessionFile === "string" ? data.sessionFile : "";
        if (!sessionFile) throw new Error("Could not determine the new chat's session file");
        worker.file = sessionFile;
        worker.cwd = fileCwd(sessionFile) || cwd;
        WORKERS.set(sessionKey(worker.file), worker);
      } else {
        try {
          const res = await workerRequest(worker, "/debug", "GET", undefined, 5000);
          const data = JSON.parse(res.text || "{}");
          if (typeof data.sessionFile === "string" && data.sessionFile) {
            worker.file = data.sessionFile;
            worker.cwd = fileCwd(worker.file) || cwd;
            // The worker may resolve a different file than the one requested
            // (for example an older automation id); keep WORKERS keyed by the
            // real file so the active chat can always find its worker.
            const passedKey = sessionKey(opts.file);
            const actualKey = sessionKey(worker.file);
            if (actualKey !== passedKey) {
              if (WORKERS.get(passedKey) === worker) WORKERS.delete(passedKey);
              WORKERS.set(actualKey, worker);
              if (SHARED.busySessions?.delete(passedKey)) SHARED.busySessions.add(actualKey);
              const queued = PENDING_WORKER_CMDS.get(passedKey);
              if (queued && queued.length) {
                const pending = PENDING_WORKER_CMDS.get(actualKey);
                if (pending && pending.length) pending.push(...queued);
                else PENDING_WORKER_CMDS.set(actualKey, [...queued]);
                PENDING_WORKER_CMDS.delete(passedKey);
              }
            }
          }
        } catch { /* keep the path we passed */ }
      }
      attachWorkerEvents(worker);
      worker.ready = true;
      if (worker.file) flushWorkerCommands(sessionKey(worker.file), worker);
      // pi can resolve --session-id to a fresh file shortly after the bridge
      // responds. Re-read /debug a few times so the hub's active/console
      // references follow that file without waiting for the next event.
      let fileChecks = 6;
      const checkWorkerFile = async () => {
        if (worker.stopping || (worker.exitCode !== null && worker.exitCode !== undefined)) return;
        let actual = "";
        try {
          const res = await workerRequest(worker, "/debug", "GET", undefined, 3000);
          if (res.status === 200) {
            const data = JSON.parse(res.text || "{}");
            if (typeof data.sessionFile === "string") actual = data.sessionFile;
          }
        } catch { /* retry below */ }
        if (actual && worker.file && !samePath(actual, worker.file)) {
          const previousFile = worker.file;
          worker.file = actual;
          adoptWorkerFile(worker, previousFile);
          return;
        }
        if (--fileChecks > 0) setTimeout(checkWorkerFile, 500);
      };
      setTimeout(checkWorkerFile, 500);
      return worker;
    } catch (err) {
      stopWorker(worker);
      throw err;
    }
  }
  function activeAutomationSessionIds(): Set<string> {
    const ids = new Set<string>();
    for (const task of automationTasks) {
      if (!task || !automationRunning.has(task.id)) continue;
      if (task.sessionMode !== "reuse" || !task.sessionId) continue;
      ids.add(task.sessionId);
    }
    return ids;
  }

  /** Find the live worker for a session file, tolerating a stale path after a TUI resume. */
  function sessionWorkerForFile(file?: string | null): any | undefined {
    if (!file) return undefined;
    const exact = WORKERS.get(sessionKey(file));
    if (exact) return exact;
    const id = sessionIdFromFile(file);
    if (!id) return undefined;
    for (const worker of WORKERS.values()) {
      if (worker?.file && sessionIdFromFile(worker.file) === id) return worker;
    }
    return undefined;
  }

  /**
   * When pi reopens the same chat under a new session file (for example, an
   * empty chat promoted to the TUI), keep the hub's active/console references
   * and queued commands pointed at the worker's canonical file. Without this,
   * the hub keeps the old path and every command fails with "that background
   * chat is not running yet".
   */
  function adoptWorkerFile(worker: any, previousFile?: string | null): string {
    const nextFile = String(worker?.file || "");
    if (!nextFile) return "";
    const previous = String(previousFile || "");
    if (!previous || samePath(previous, nextFile)) return nextFile;
    const oldKey = sessionKey(previous);
    const newKey = sessionKey(nextFile);
    if (WORKERS.get(oldKey) === worker) {
      WORKERS.delete(oldKey);
      WORKERS.set(newKey, worker);
    }
    if (SHARED.busySessions?.delete(oldKey)) SHARED.busySessions.add(newKey);
    const queued = PENDING_WORKER_CMDS.get(oldKey);
    if (queued && queued.length) {
      const pending = PENDING_WORKER_CMDS.get(newKey);
      if (pending && pending.length) pending.push(...queued);
      else PENDING_WORKER_CMDS.set(newKey, [...queued]);
      PENDING_WORKER_CMDS.delete(oldKey);
    }
    let activeChanged = false;
    if (SHARED.activeSessionFile && samePath(SHARED.activeSessionFile, previous)) {
      SHARED.activeSessionFile = nextFile;
      activeChanged = true;
    }
    let consoleChanged = false;
    if (CONSOLE.file && samePath(CONSOLE.file, previous)) {
      CONSOLE.file = nextFile;
      consoleChanged = true;
    }
    if (activeChanged) {
      refreshHostTerminalStreams();
      broadcast({ type: "session_switched", file: nextFile, sessionFile: nextFile });
    }
    if (consoleChanged) broadcastConsoleState();
    return nextFile;
  }

  async function ensureWorkerForFile(file: string): Promise<any> {
    const key = sessionKey(file);
    // A scheduled/manual automation writes this session in a headless child.
    // Opening the same chat as an interactive worker would create two writers
    // and let stale pi-crew notifications pull the UI worker into old runs.
    // Keep the chat closed while the run is active; it can be opened again
    // (fresh from disk) once the run finishes.
    const activeAutomationIds = activeAutomationSessionIds();
    if (activeAutomationIds.size && activeAutomationIds.has(sessionIdFromFile(file))) {
      throw new Error("An automation run is currently using this chat. Use Automations → Watch live to follow it; open the chat again after the run finishes.");
    }
    const live = sessionWorkerForFile(file);
    if (live?.ready) return live;
    const pending = WORKER_PROMISES.get(key);
    if (pending) return pending;
    if (!existsSync(file)) throw new Error("Chat file not found");
    const promise = spawnSessionWorker({ file });
    WORKER_PROMISES.set(key, promise);
    try {
      const worker = await promise;
      worker.promise = promise;
      return worker;
    } finally {
      if (WORKER_PROMISES.get(key) === promise) WORKER_PROMISES.delete(key);
    }
  }
  async function hubSwitchSession(file: string): Promise<void> {
    const seq = (SHARED.workerSeq || 0) + 1;
    SHARED.workerSeq = seq;
    const prevActive = activeSessionFile();
    if (prevActive && !samePath(prevActive, file)) void closeConsole("switch");
    const parent = parentSessionFile();
    if (parent && samePath(parent, file)) {
      if (SHARED.workerSeq === seq) {
        SHARED.activeSessionFile = file;
        broadcast({ type: "session_switched", file, sessionFile: file });
      }
      return;
    }
    if (prevActive && samePath(prevActive, file)) {
      if (SHARED.workerSeq === seq) {
        SHARED.activeSessionFile = file;
        broadcast({ type: "session_switched", file, sessionFile: file });
      }
      return;
    }
    const worker = await ensureWorkerForFile(file);
    if (SHARED.workerSeq !== seq) return;
    SHARED.activeSessionFile = worker.file || file;
    broadcast({ type: "session_switched", file: worker.file || file, sessionFile: worker.file || file });
  }
  // The model of the chat the user is looking at right now. Workers report it
  // over /debug; the hub's own session reports from its live context. Used so
  // new chats inherit the current model instead of the built-in default.
  async function currentChatModel(): Promise<{ provider: string; id: string } | null> {
    const asModel = (m: any): { provider: string; id: string } | null => {
      const id = String(m?.id || "").trim();
      const provider = String(m?.provider || "").trim();
      return id && provider ? { provider, id } : null;
    };
    const file = activeSessionFile();
    if (file) {
      const parent = parentSessionFile();
      if (!parent || !samePath(parent, file)) {
        const worker = WORKERS.get(sessionKey(file));
        if (worker && worker.ready && worker.exitCode == null) {
          try {
            const res = await workerRequest(worker, "/debug", "GET", undefined, 2500);
            const data = JSON.parse(res.text || "{}");
            const m = asModel(data.model);
            if (m) return m;
          } catch { /* fall back to the hub's own model */ }
        }
      }
    }
    try { return asModel(ctxRef?.model); } catch { return null; }
  }
  async function hubNewSession(cwdOverride?: string): Promise<any> {
    const seq = (SHARED.workerSeq || 0) + 1;
    SHARED.workerSeq = seq;
    const prevActive = activeSessionFile();
    if (prevActive) void closeConsole("switch");
    let cwd = selectedCwd();
    if (cwdOverride) {
      const want = resolve(String(cwdOverride));
      try {
        if (!existsSync(want) || !statSync(want).isDirectory()) throw new Error("not a directory");
      } catch {
        throw new Error("Workspace folder not found: " + want);
      }
      cwd = want;
    }
    const sessionId = "appello-" + Date.now().toString(36) + "-" + randomBytes(3).toString("hex");
    const model = await currentChatModel();
    const worker = await spawnSessionWorker({ sessionId, cwd, model });
    if (SHARED.workerSeq === seq) {
      SHARED.activeSessionFile = worker.file;
      broadcast({ type: "session_switched", file: worker.file, sessionFile: worker.file });
    }
    return worker;
  }

  // ---------- on-demand pi console (headless chats by default) ----------
  // A normal chat runs as a headless RPC worker. Clicking the pi console
  // promotes just the selected chat to an interactive TUI, and closing the
  // console (or switching away) demotes it back to headless once idle.
  function consoleDisplayMessage(act: { busy: boolean; runningJobs: number }): string {
    if (act.busy) return "Pi console will connect when the current turn finishes.";
    if (act.runningJobs > 0) return "Pi console will connect when running background jobs finish.";
    return "";
  }
  function consoleAvailableFor(file: string | null): boolean {
    const parent = parentSessionFile();
    if (file && parent && samePath(file, parent)) return !!HOST_TERMINAL_PORT;
    return existsSync(hostPtyScript());
  }
  function broadcastConsoleState(): void {
    broadcast({
      type: "console_state",
      state: CONSOLE.state,
      sessionFile: CONSOLE.file,
      activeSessionFile: activeSessionFile(),
      reason: CONSOLE.reason || "",
      message: CONSOLE.message || "",
    });
  }
  function stopConsoleWaitTimer(): void {
    if (CONSOLE.waitTimer) { clearInterval(CONSOLE.waitTimer); CONSOLE.waitTimer = null; }
  }
  function cancelWorkerHandback(worker: any): void {
    if (!worker) return;
    if (worker.handoffTimer) { clearTimeout(worker.handoffTimer); worker.handoffTimer = null; }
    worker.pendingHandback = false;
  }
  function consoleOwns(worker: any): boolean {
    return !!(worker?.file && CONSOLE.file && samePath(CONSOLE.file, worker.file) && CONSOLE.state !== "closed");
  }
  function armConsoleWait(seq: number, file: string): void {
    stopConsoleWaitTimer();
    CONSOLE.waitTimer = setInterval(() => { void tryOpenConsoleWhenIdle(seq, file); }, 450);
  }
  async function tryOpenConsoleWhenIdle(seq: number, file: string): Promise<void> {
    if (CONSOLE.seq !== seq || CONSOLE.state !== "waiting" || !CONSOLE.file || !samePath(CONSOLE.file, file)) {
      stopConsoleWaitTimer();
      return;
    }
    if (!samePath(activeSessionFile() || "", file)) { stopConsoleWaitTimer(); return; }
    const key = sessionKey(file);
    const worker = WORKERS.get(key);
    if (!worker || !worker.ready || TRANSITIONS.has(key)) return;
    if (worker.mode === "tui") cancelWorkerHandback(worker);
    const act = await workerActivity(worker);
    if (CONSOLE.seq !== seq || CONSOLE.state !== "waiting") return;
    if (act.busy || act.runningJobs > 0) {
      const reason = act.busy ? "busy" : "jobs";
      const message = consoleDisplayMessage(act);
      if (CONSOLE.reason !== reason || CONSOLE.message !== message) {
        CONSOLE.reason = reason;
        CONSOLE.message = message;
        broadcastConsoleState();
      }
      return;
    }
    stopConsoleWaitTimer();
    CONSOLE.state = "opening";
    CONSOLE.reason = "";
    CONSOLE.message = "";
    broadcastConsoleState();
    if (worker.mode === "tui") {
      cancelWorkerHandback(worker);
      const current = WORKERS.get(key);
      if (!current || current !== worker || !current.ready) return;
      current.consoleOpen = true;
      CONSOLE.state = "open";
      broadcastConsoleState();
      return;
    }
    const res = await promoteWorkerToTui(worker, seq);
    if (res.ok) {
      CONSOLE.state = "open";
      broadcastConsoleState();
      return;
    }
    if (CONSOLE.seq !== seq || CONSOLE.state !== "opening") return;
    CONSOLE.state = res.busy ? "waiting" : "closed";
    CONSOLE.reason = res.busy ? (res.reason || "busy") : "";
    CONSOLE.message = res.busy ? (res.message || "") : "";
    if (!res.busy) CONSOLE.file = null;
    broadcastConsoleState();
    if (res.busy) armConsoleWait(seq, file);
  }
  async function promoteWorkerToTui(worker: any, seq: number): Promise<{ ok: boolean; busy?: boolean; reason?: string; message?: string; error?: string }> {
    const file = worker?.file;
    if (!file) return { ok: false, error: "That chat has no session file." };
    const key = sessionKey(file);
    if (TRANSITIONS.has(key)) return { ok: false, busy: true, reason: "transition", message: "The chat is reconnecting; the console will connect when it is ready." };
    TRANSITIONS.add(key);
    worker.transitioning = true;
    try {
      const act = await workerActivity(worker);
      if (CONSOLE.seq !== seq || CONSOLE.state !== "opening" || !samePath(activeSessionFile() || "", file)) {
        return { ok: false, error: "Console request was canceled." };
      }
      if (act.busy || act.runningJobs > 0) {
        return { ok: false, busy: true, reason: act.busy ? "busy" : "jobs", message: consoleDisplayMessage(act) };
      }
      let next: any;
      try {
        next = await swapWorkerMode(worker, "tui");
      } catch (err: any) {
        const restored = err?.restored || sessionWorkerForFile(file);
        if (restored) {
          restored.transitioning = false;
          const restoredKey = sessionKey(adoptWorkerFile(restored, file));
          flushWorkerCommands(restoredKey, restored);
        }
        return { ok: false, error: "Could not start the pi console: " + String(err?.message || err) };
      }
      const canonical = String(next.file || file);
      const activeNow = activeSessionFile();
      const stillOnChat = !!(activeNow && (samePath(activeNow, file) || samePath(activeNow, canonical)));
      if (CONSOLE.seq !== seq || CONSOLE.state !== "opening" || !stillOnChat) {
        next.consoleOpen = false;
        next.transitioning = false;
        const nextKey = sessionKey(adoptWorkerFile(next, file));
        flushWorkerCommands(nextKey, next);
        beginWorkerHandback(next);
        return { ok: false, error: "Console request was canceled." };
      }
      next.consoleOpen = true;
      next.transitioning = false;
      const nextKey = sessionKey(adoptWorkerFile(next, file));
      flushWorkerCommands(nextKey, next);
      return { ok: true, sessionFile: canonical };
    } finally {
      TRANSITIONS.delete(key);
      const current = WORKERS.get(key);
      if (current?.transitioning) current.transitioning = false;
    }
  }
  async function swapWorkerMode(worker: any, mode: "headless" | "tui"): Promise<any> {
    const file = worker?.file;
    if (!file) throw new Error("That chat has no session file.");
    const key = sessionKey(file);
    const cwd = worker.cwd || fileCwd(file) || process.cwd();
    const previousMode = worker.mode === "tui" ? "tui" : "headless";
    const snap = await getWorkerJobs(worker);
    stopWorker(worker);
    let next: any;
    try {
      next = await spawnSessionWorker({ file, cwd, mode });
    } catch (err: any) {
      // Put a worker back in the map so the chat stays usable even if TUI/PTY
      // startup failed; the caller reports the error.
      let restored: any = null;
      try { restored = await spawnSessionWorker({ file, cwd, mode: previousMode }); } catch { /* ignore */ }
      if (restored) {
        restored.transitioning = false;
        WORKERS.set(sessionKey(restored.file || file), restored);
      }
      const e: any = new Error(String(err?.message || err));
      e.restored = restored;
      throw e;
    }
    if (snap.length) await restoreWorkerJobs(next, snap);
    return next;
  }
  function beginWorkerHandback(worker: any): void {
    if (!worker || worker.mode !== "tui" || worker.transitioning || worker.pendingHandback) return;
    const file = worker.file;
    if (!file) return;
    const key = sessionKey(file);
    worker.pendingHandback = true;
    const tick = async () => {
      worker.handoffTimer = null;
      if (worker.stopping || WORKERS.get(key) !== worker) { worker.pendingHandback = false; return; }
      if (consoleOwns(worker)) { worker.pendingHandback = false; return; }
      if (TRANSITIONS.has(key)) { worker.handoffTimer = setTimeout(tick, 400); return; }
      const act = await workerActivity(worker);
      if (worker.stopping || WORKERS.get(key) !== worker) { worker.pendingHandback = false; return; }
      if (consoleOwns(worker)) { worker.pendingHandback = false; return; }
      if (act.busy || act.runningJobs > 0) { worker.handoffTimer = setTimeout(tick, 500); return; }
      TRANSITIONS.add(key);
      worker.transitioning = true;
      let swapped = false;
      try {
        const act2 = await workerActivity(worker);
        if (consoleOwns(worker)) return;
        if (act2.busy || act2.runningJobs > 0) return;
        let next: any;
        try {
          next = await swapWorkerMode(worker, "headless");
        } catch (err: any) {
          const restored = err?.restored || sessionWorkerForFile(file);
          if (restored) {
            restored.consoleOpen = false;
            const restoredKey = sessionKey(adoptWorkerFile(restored, file));
            flushWorkerCommands(restoredKey, restored);
            if (restored.mode === "tui" && !consoleOwns(restored)) {
              restored.pendingHandback = false;
              setTimeout(() => beginWorkerHandback(restored), 40);
            }
          }
          try { console.error(`pi-remote: could not return chat to headless mode: ${String((err as any)?.message || err)}`); } catch { /* ignore */ }
          return;
        }
        swapped = true;
        next.consoleOpen = false;
        next.transitioning = false;
        next.pendingHandback = false;
        const nextKey = sessionKey(adoptWorkerFile(next, file));
        flushWorkerCommands(nextKey, next);
      } finally {
        worker.pendingHandback = false;
        worker.transitioning = false;
        TRANSITIONS.delete(key);
      }
      if (!swapped && WORKERS.get(key) === worker && !consoleOwns(worker)) {
        worker.pendingHandback = true;
        worker.handoffTimer = setTimeout(tick, 600);
      }
    };
    worker.handoffTimer = setTimeout(tick, 40);
  }
  async function closeConsole(reason = "user"): Promise<any> {
    const oldFile = CONSOLE.file;
    const oldState = CONSOLE.state;
    ++CONSOLE.seq;
    stopConsoleWaitTimer();
    CONSOLE.state = "closed";
    CONSOLE.file = null;
    CONSOLE.reason = "";
    CONSOLE.message = "";
    broadcastConsoleState();
    closeHostTerminalStreams();
    if (oldFile && !(parentSessionFile() && samePath(parentSessionFile()!, oldFile))) {
      const worker = WORKERS.get(sessionKey(oldFile));
      if (worker) worker.consoleOpen = false;
      if (worker?.mode === "tui" && oldState !== "opening" && !worker.transitioning) {
        beginWorkerHandback(worker);
      }
    }
    return { ok: true, state: "closed", closed: true, reason };
  }
  async function openConsoleForActive(): Promise<any> {
    let file = activeSessionFile();
    if (!file) return { ok: false, error: "No active chat." };
    const known = sessionWorkerForFile(file);
    if (known?.file && !samePath(known.file, file)) {
      adoptWorkerFile(known, file);
      file = known.file;
    }
    const parent = parentSessionFile();
    const isParent = !!(parent && samePath(parent, file));
    if (CONSOLE.file && CONSOLE.state !== "closed" && !samePath(CONSOLE.file, file)) {
      await closeConsole("switch");
    }
    if (CONSOLE.file && samePath(CONSOLE.file, file)) {
      if (CONSOLE.state === "open") return { ok: true, state: "open", already: true, sessionFile: file };
      if (CONSOLE.state === "waiting") return { ok: true, state: "waiting", waiting: true, reason: CONSOLE.reason, message: CONSOLE.message, sessionFile: file };
      if (CONSOLE.state === "opening") return { ok: true, state: "opening", waiting: true, message: "Connecting the pi console…", sessionFile: file };
    }
    if (!consoleAvailableFor(file)) {
      return { ok: false, error: isParent ? "The pi console is not available for the connected session." : "The pi console runtime (host-pty) is not available." };
    }
    if (isParent) {
      stopConsoleWaitTimer();
      ++CONSOLE.seq;
      CONSOLE.file = file;
      CONSOLE.state = "open";
      CONSOLE.reason = "";
      CONSOLE.message = "";
      broadcastConsoleState();
      return { ok: true, state: "open", sessionFile: file };
    }
    const key = sessionKey(file);
    const worker = WORKERS.get(key);
    const transitioning = TRANSITIONS.has(key);
    if (!transitioning && (!worker || !worker.ready)) return { ok: false, error: "That chat is still starting; try again in a moment." };
    stopConsoleWaitTimer();
    const seq = ++CONSOLE.seq;
    CONSOLE.file = file;
    CONSOLE.reason = "";
    CONSOLE.message = "";
    if (transitioning) {
      CONSOLE.state = "waiting";
      CONSOLE.message = "The chat is reconnecting; the console will connect when it is ready.";
      broadcastConsoleState();
      armConsoleWait(seq, file);
      return { ok: true, state: "waiting", waiting: true, message: CONSOLE.message, sessionFile: file };
    }
    if (worker.mode === "tui") cancelWorkerHandback(worker);
    const act = await workerActivity(worker);
    if (CONSOLE.seq !== seq || !samePath(activeSessionFile() || "", file)) {
      return { ok: false, error: "The active chat changed before the console could connect." };
    }
    if (act.busy || act.runningJobs > 0) {
      CONSOLE.state = "waiting";
      CONSOLE.reason = act.busy ? "busy" : "jobs";
      CONSOLE.message = consoleDisplayMessage(act);
      broadcastConsoleState();
      armConsoleWait(seq, file);
      return { ok: true, state: "waiting", waiting: true, reason: CONSOLE.reason, message: CONSOLE.message, sessionFile: file };
    }
    if (worker.mode === "tui") {
      cancelWorkerHandback(worker);
      worker.consoleOpen = true;
      CONSOLE.state = "open";
      broadcastConsoleState();
      return { ok: true, state: "open", sessionFile: file };
    }
    CONSOLE.state = "opening";
    broadcastConsoleState();
    const res = await promoteWorkerToTui(worker, seq);
    if (res.ok) {
      if (CONSOLE.seq === seq && CONSOLE.state === "opening") {
        CONSOLE.state = "open";
        broadcastConsoleState();
      }
      return { ok: true, state: "open", sessionFile: CONSOLE.file || file };
    }
    if (res.busy) {
      if (CONSOLE.seq === seq && CONSOLE.state === "opening") {
        CONSOLE.state = "waiting";
        CONSOLE.reason = res.reason || "busy";
        CONSOLE.message = res.message || "";
        broadcastConsoleState();
        armConsoleWait(seq, file);
      }
      return { ok: true, state: "waiting", waiting: true, reason: CONSOLE.reason, message: CONSOLE.message, sessionFile: file };
    }
    if (CONSOLE.seq === seq && CONSOLE.state === "opening") {
      CONSOLE.state = "closed";
      CONSOLE.file = null;
      CONSOLE.reason = "";
      CONSOLE.message = "";
      broadcastConsoleState();
      closeHostTerminalStreams();
    }
    return { ok: false, error: res.error || "Could not open the pi console." };
  }

  function tailText(s: string, max: number): string {
    return s.length > max ? s.slice(-max) : s;
  }
  function findAutomationSessionFiles(workspace: string, sessionId: string): string[] {
    const files: string[] = [];
    if (!sessionId) return files;
    const root = join(AGENT_DIR, "sessions");
    try {
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const dir = join(root, entry.name);
        let names: string[] = [];
        try { names = readdirSync(dir); } catch { continue; }
        for (const name of names) {
          if (!name.endsWith(`_${sessionId}.jsonl`)) continue;
          const file = join(dir, name);
          try {
            const header = JSON.parse(readFileSync(file, "utf-8").split("\n")[0]);
            if (samePath(header?.cwd || "", workspace)) files.push(file);
          } catch { /* unreadable or not a pi session */ }
        }
      }
    } catch { /* session directory may not exist yet */ }
    return files;
  }
  function archiveAutomationSession(workspace: string, sessionId: string): string[] {
    const files = findAutomationSessionFiles(workspace, sessionId);
    if (!files.length) return [];
    const archiveDir = join(AGENT_DIR, "automation-session-archive");
    mkdirSync(archiveDir, { recursive: true });
    const moved: string[] = [];
    for (const file of files) {
      const target = join(archiveDir, `${Date.now()}-${basename(file)}`);
      try { renameSync(file, target); moved.push(target); } catch { /* best effort */ }
    }
    return moved;
  }
  function findLatestAutomationSessionFile(task: AutomationTask): string | null {
    const workspace = task.workspace || ctxRef?.cwd || process.cwd();
    const files: string[] = [];
    const root = join(AGENT_DIR, "sessions");
    try {
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const dir = join(root, entry.name);
        let names: string[] = [];
        try { names = readdirSync(dir); } catch { continue; }
        for (const name of names) {
          const matches = task.sessionMode === "reuse"
            ? (!!task.sessionId && name.endsWith(`_${task.sessionId}.jsonl`))
            : name.includes(`_automation-${task.id}-`);
          if (!matches) continue;
          const file = join(dir, name);
          try {
            const header = JSON.parse(readFileSync(file, "utf-8").split("\n")[0]);
            if (samePath(header?.cwd || "", workspace)) files.push(file);
          } catch { /* not a readable pi session */ }
        }
      }
    } catch { /* session directory may not exist */ }
    if (!files.length) return null;
    files.sort((a, b) => {
      try { return statSync(b).mtimeMs - statSync(a).mtimeMs; } catch { return 0; }
    });
    return files[0];
  }
  function liveContentToText(content: any): string {
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    return content
      .map((part: any) => part?.type === "text" ? String(part.text || "") : "")
      .filter(Boolean)
      .join("\n");
  }
  function automationLiveSnapshot(task: AutomationTask): any {
    const workspace = task.workspace || ctxRef?.cwd || process.cwd();
    const file = findLatestAutomationSessionFile(task);
    const running = automationRunning.has(task.id);
    const entries: any[] = [];
    let sessionId = "";
    let sessionUpdatedAt = 0;
    if (file) {
      try { sessionUpdatedAt = statSync(file).mtimeMs; } catch { /* ignore */ }
      sessionId = sessionIdFromFile(file);
      try {
        const raw = readFileSync(file, "utf-8");
        for (const line of raw.split("\n")) {
          if (!line.trim()) continue;
          let e: any; try { e = JSON.parse(line); } catch { continue; }
          const m = e?.message || {};
          const at = e?.timestamp || m?.timestamp || null;
          if (e.type === "message") {
            if (m.role === "user") {
              const text = liveContentToText(m.content).trim();
              if (text) entries.push({ kind: "user", at, text: text.slice(0, 1200) });
            } else if (m.role === "assistant") {
              const parts = Array.isArray(m.content) ? m.content : [];
              for (const part of parts) {
                if (part?.type === "text" && String(part.text || "").trim()) {
                  entries.push({ kind: "assistant", at, text: String(part.text).trim().slice(0, 1200) });
                } else if (part?.type === "toolCall") {
                  const args = part?.arguments ?? {};
                  const detail = typeof args?.command === "string" ? args.command : JSON.stringify(args);
                  entries.push({ kind: "tool", at, name: String(part.name || "tool"), text: String(detail || "").slice(0, 900) });
                }
              }
            } else if (m.role === "toolResult") {
              const text = liveContentToText(m.content).trim();
              if (text) entries.push({ kind: "result", at, name: String(m.toolName || "tool"), text: text.slice(0, 900), isError: !!m.isError });
            }
          } else if (e.type === "custom" || e.type === "custom_message") {
            const text = liveContentToText(e.content ?? e.message?.content ?? "").trim();
            if (text) entries.push({ kind: "event", at, text: text.slice(0, 600) });
          }
        }
      } catch { /* the child may be appending while we read */ }
    }
    const teams: any[] = [];
    for (const runsRoot of crewRunRoots(workspace)) {
      let names: string[] = [];
      try {
        names = readdirSync(runsRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
      } catch { continue; }
      for (const name of names) {
        try {
          const dir = join(runsRoot, name);
          const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf-8"));
          if (!sessionId || manifest.ownerSessionId !== sessionId) continue;
          const created = Date.parse(String(manifest.createdAt || ""));
          if (task.lastRunAt && Number.isFinite(created) && created < task.lastRunAt - 30000) continue;
          const team: any = {
            runId: manifest.runId || name, team: manifest.team || "", status: manifest.status || "",
            createdAt: manifest.createdAt || null, updatedAt: manifest.updatedAt || null, tasks: [],
          };
          try {
            const tasks = JSON.parse(readFileSync(join(dir, "tasks.json"), "utf-8"));
            if (Array.isArray(tasks)) team.tasks = tasks.slice(0, 4).map((x: any) => {
              const progress = x?.agentProgress || {};
              const recent = Array.isArray(progress.recentTools) ? progress.recentTools.slice(-2) : [];
              return {
                id: x?.id, agent: x?.agent, status: x?.status,
                toolCount: progress.toolCount ?? null, lastActivityAt: progress.lastActivityAt ?? null,
                error: x?.error ? String(x.error).slice(0, 200) : "",
                recentTools: recent.map((r: any) => ({
                  tool: r?.tool || r?.name || "tool", endedAt: r?.endedAt || null, args: String(r?.args || "").slice(0, 160),
                })),
              };
            });
          } catch { /* task snapshot may be mid-write */ }
          teams.push(team);
        } catch { /* ignore malformed run snapshots */ }
      }
    }
    teams.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    return {
      ok: true, id: task.id, name: task.name, running,
      lastStatus: task.lastStatus || "", lastError: task.lastError || "",
      startedAt: task.lastRunAt || null,
      elapsedMs: running && task.lastRunAt ? Date.now() - task.lastRunAt : (task.lastDurationMs ?? null),
      timeoutMinutes: AUTOMATION_RUN_TIMEOUT_MINUTES,
      sessionId, sessionFile: file ? basename(file) : null, sessionUpdatedAt: sessionUpdatedAt || null,
      entries: entries.slice(-80), teams: teams.slice(0, 6), serverNow: Date.now(),
    };
  }
  function runAutomationTask(task: AutomationTask, manual: boolean): boolean {
    if (automationRunning.has(task.id)) return false;
    const previousStatus = task.lastStatus;
    automationRunning.add(task.id);
    const started = Date.now();
    task.lastRunAt = started;
    task.lastStatus = "running";
    task.lastError = "";
    task.updatedAt = started;
    task.runCount = (task.runCount || 0) + 1;
    let child: any = null;
    let settled = false;
    let killTimer: any = null;
    let out = "";
    let err = "";
    const finish = (status: "ok" | "error" | "cancelled", extra?: string) => {
      if (settled) return;
      settled = true;
      if (killTimer) clearTimeout(killTimer);
      automationRunning.delete(task.id);
      const current = automationTasks.find((t) => t.id === task.id);
      if (current) {
        current.lastStatus = status;
        current.lastError = status === "ok" ? "" : tailText((extra || err || out || "Automation failed").trim(), 2000);
        current.lastDurationMs = Date.now() - started;
        current.updatedAt = Date.now();
        if (current.status === "enabled" && current.repeat === "once") {
          current.status = "ended";
          current.nextRunAt = null;
        } else if (current.status === "enabled" && current.repeat !== "once" && !manual) {
          current.nextRunAt = computeNextRun(current, Date.now()) || current.nextRunAt;
        }
        saveAutomations();
        broadcastAutomations();
      }
      broadcast({ type: "automation_finished", id: task.id, ok: status === "ok" });
    };
    try {
      const cli = findPiCliEntry();
      if (!cli) { finish("error", "Could not locate the pi CLI for automation runs"); return false; }
      const workspace = task.workspace || ctxRef?.cwd || process.cwd();
      if (!existsSync(workspace)) { finish("error", "Workspace folder not found: " + workspace); return false; }
      let sessionId = task.sessionMode === "new"
        ? `automation-${task.id}-${Date.now()}`
        : (task.sessionId || (task.sessionId = `automation-${task.id}`));
      // An open interactive worker for this session would compete with the
      // headless run and could act on stale pi-crew notifications. Close it;
      // the run's transcript can be opened fresh after the child finishes.
      stopAutomationSessionWorkers(sessionId);
      // A failed/timed-out manager chat is a poisoned history: its old team and
      // notification noise can dominate the next attempt. Keep history after a
      // successful run, but archive it before starting after a failure (or if
      // it grows beyond a safe size). The stable session id is retained.
      if (task.sessionMode === "reuse") {
        const failedLast = !!previousStatus && previousStatus !== "ok" && previousStatus !== "running";
        const existing = findAutomationSessionFiles(workspace, sessionId);
        const tooLarge = existing.some((f) => {
          try { return statSync(f).size > 2 * 1024 * 1024; } catch { return false; }
        });
        if (failedLast || tooLarge) {
          archiveAutomationSession(workspace, sessionId);
          const remaining = findAutomationSessionFiles(workspace, sessionId);
          if (remaining.length) {
            // A stopped worker can still hold the JSONL briefly on Windows.
            // Never let a poisoned transcript be reused: switch to a fresh id
            // when the archive could not move the old file.
            sessionId = `automation-${task.id}-${Date.now()}`;
            task.sessionId = sessionId;
          }
        }
      }
      const modelArgs: string[] = [];
      if (task.model?.provider && task.model?.id) {
        modelArgs.push("--provider", task.model.provider, "--model", task.model.id);
      }
      const args = [cli, "--session-id", sessionId, "--approve", ...modelArgs, "-p", "--", task.instruction];
      const deadlineMs = started + AUTOMATION_RUN_TIMEOUT_MS - 15 * 60 * 1000;
      const env = { ...process.env, APPELLO_AUTOMATION_CHILD: "1", APPELLO_AUTOMATION_DEADLINE_MS: String(deadlineMs) };
      child = spawn(process.execPath, args, {
        cwd: workspace, env, windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout?.on("data", (c: Buffer) => { out = tailText(out + c.toString("utf8"), 40000); });
      child.stderr?.on("data", (c: Buffer) => { err = tailText(err + c.toString("utf8"), 40000); });
      child.on("error", (e: any) => finish("error", String(e?.message ?? e)));
      child.on("close", (code: number | null) => {
        if (code === 0) finish("ok");
        else finish("error", `Automation exited with code ${code}${err ? "\n" + tailText(err, 1800) : ""}`);
      });
      killTimer = setTimeout(() => {
        try { child?.kill(); } catch { /* ignore */ }
        finish("error", `Automation timed out after ${AUTOMATION_RUN_TIMEOUT_MINUTES} minutes`);
      }, AUTOMATION_RUN_TIMEOUT_MS);
      saveAutomations();
      broadcastAutomations();
      return true;
    } catch (e: any) {
      finish("error", String(e?.message ?? e));
      return false;
    }
  }
  function automationTick() {
    const now = Date.now();
    let repaired = false;
    for (const task of automationTasks) {
      if (task.status !== "enabled" || automationRunning.has(task.id)) continue;
      // Earlier builds could store a repeating task's next run hours in the
      // future because of the timezone conversion bug. Re-derive any future
      // repeating schedule so existing tasks self-heal after the upgrade.
      if (task.repeat !== "once" && task.nextRunAt && task.nextRunAt > now) {
        const expected = computeNextRun(task, now);
        if (expected && expected !== task.nextRunAt) {
          task.nextRunAt = expected;
          task.updatedAt = now;
          repaired = true;
        }
      }
      if (!task.nextRunAt) {
        const next = computeNextRun(task, now);
        if (next) { task.nextRunAt = next; task.updatedAt = now; saveAutomations(); }
        continue;
      }
      if (task.nextRunAt <= now) {
        if (task.repeat === "once") task.nextRunAt = null;
        else task.nextRunAt = computeNextRun(task, now);
        task.updatedAt = now;
        saveAutomations();
        runAutomationTask(task, false);
      }
    }
    if (repaired) { saveAutomations(); broadcastAutomations(); }
  }
  function startAutomationScheduler() {
    if (SHARED.automationTimer) { try { clearInterval(SHARED.automationTimer); } catch { /* ignore */ } }
    SHARED.automationTimer = setInterval(() => { try { automationTick(); } catch { /* ignore */ } }, AUTOMATION_TICK_MS);
    try { (SHARED.automationTimer as any).unref?.(); } catch { /* ignore */ }
    setTimeout(() => { try { automationTick(); } catch { /* ignore */ } }, 2500);
  }
  loadAutomations();
  loadTeamTemplates();
  try {
    const anyPi = pi as any;
    if (typeof anyPi.registerTool === "function") {
      anyPi.registerTool({
        name: "automation_create",
        label: "Create automation task",
        description:
          "Create a scheduled automation task that runs the given instruction in a workspace at a chosen local time. Use this when the user asks to create an automation task in a session.",
        promptSnippet: "Create a scheduled automation task for the user",
        promptGuidelines: [
          "When the user asks to create an automation task, call automation_create with a clear name, instruction, schedule, and workspace.",
          "Use the workspace path the user linked; if unspecified, omit workspace to use the current workspace.",
          "Interpret natural schedules like 'every Friday at 16:00' as repeat=weekly, weekday=5 (Sunday=0), time=16:00, and pass the user's time zone when known.",
        ],
        parameters: {
          type: "object",
          properties: {
            name: { type: "string", description: "Short task name." },
            instruction: { type: "string", description: "What the automation should do each time it runs." },
            repeat: { type: "string", enum: ["once", "daily", "weekdays", "weekly"], description: "How often to run." },
            date: { type: "string", description: "Date YYYY-MM-DD for a once task." },
            time: { type: "string", description: "Local time HH:MM (24-hour)." },
            weekday: { type: "integer", description: "Weekday for weekly tasks, Sunday=0 through Saturday=6." },
            timezone: { type: "string", description: "IANA time zone, e.g. America/Chicago." },
            workspace: { type: "string", description: "Workspace folder path; defaults to the current workspace." },
            sessionMode: { type: "string", enum: ["reuse", "new"], description: "Reuse one dedicated session (default) or create a new session each run." },
          },
          required: ["name", "instruction", "repeat", "time"],
          additionalProperties: false,
        },
        async execute(_toolCallId: string, params: any) {
          const task = createAutomationFromInput(params || {});
          return {
            content: [{ type: "text", text: `Created automation task "${task.name}" (${task.id}). Next run: ${task.nextRunAt ? new Date(task.nextRunAt).toLocaleString() : "not scheduled"}.` }],
            details: { task: publicAutomation(task) },
          };
        },
      });
    }
  } catch { /* host without registerTool */ }

  // ---------- remote control: bridge side ----------
  // The bridge is the rendezvous between the desktop shell (arms a session and
  // polls for commands) and the rc_* agent tools (queue them and await results).
  // All state lives in SHARED.rc; nothing is written to disk.
  const RC_IDLE_MS = 5 * 60 * 1000;
  const RC_MAX_STEPS = 60;
  const RC_TIMEOUT_MS = 30000;
  const RC_APPROVAL_TIMEOUT_MS = 180000;

  /** The current arm, or null. An arm silent for 5 minutes is dropped on sight. */
  function rcActiveArm(): any {
    const rc = SHARED.rc;
    const arm = rc?.arm;
    if (!arm) return null;
    const last = Number(arm.last || arm.at || 0);
    if (!last || Date.now() - last > RC_IDLE_MS) {
      rcClear("idle");
      return null;
    }
    return arm;
  }

  /** Drop the arm and everything waiting on it; the UI hears about it over SSE. */
  function rcClear(reason: string) {
    const rc = SHARED.rc;
    if (!rc?.arm) return;
    rc.arm = null;
    rc.queue.length = 0;
    rc.inflight.clear();
    const waiters = [...rc.waiters.values()];
    rc.waiters.clear();
    for (const waiter of waiters) {
      try { waiter.reject(new Error("Remote control was turned off")); } catch { /* ignore */ }
    }
    const approvals = [...rc.approvals.values()];
    rc.approvals.clear();
    for (const ack of approvals) {
      try { ack(false); } catch { /* ignore */ }
    }
    broadcast({ type: "rc_state", armed: false, reason });
  }

  /** Actions risky enough to need an explicit yes from the user before they run. */
  function rcApprovalReason(tool: string, params: any): string | null {
    if (tool === "rc_clipboard_get") return "Read the clipboard text";
    if (tool === "rc_keyboard_key") {
      const combo = String((params && params.combo) || "").trim().toLowerCase();
      const keys = combo.split("+").map((k) => k.trim()).filter(Boolean);
      if (keys.includes("enter") || keys.includes("return")) {
        return "Press " + combo + " (can submit or confirm)";
      }
      if (["alt+f4", "ctrl+w", "ctrl+q", "win+r"].includes(combo)) {
        return "Press " + combo + " (closes or opens system UI)";
      }
    }
    return null;
  }

  /**
   * Run one remote-control action: check the arm, spend a step, ask for approval
   * when needed, queue the command on the bridge and wait for the shell result.
   */
  async function rcCallTool(tool: string, params: any) {
    const arm = rcActiveArm();
    if (!arm) {
      throw new Error("Remote control is OFF. The user must turn on the monitor button in the chat bar first.");
    }
    const cur = ctxRef?.sessionManager?.getSessionFile?.() ?? null;
    if (arm.sessionFile && cur && !samePath(arm.sessionFile, cur)) {
      throw new Error("Remote control was armed for a different chat. Ask the user to turn it on again.");
    }
    if (Number(arm.steps || 0) >= RC_MAX_STEPS) {
      rcClear("budget");
      throw new Error("Remote control step limit reached (60 actions per arm). Ask the user to turn the monitor button back on.");
    }
    arm.steps = Number(arm.steps || 0) + 1;
    arm.last = Date.now();

    const reason = rcApprovalReason(tool, params);
    if (reason) {
      const approvalId = "apr_" + randomBytes(6).toString("hex");
      const allow = await new Promise<boolean>((resolveApproval) => {
        let settled = false;
        let timer: any = null;
        const finish = (value: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          SHARED.rc.approvals.delete(approvalId);
          resolveApproval(value);
        };
        timer = setTimeout(() => finish(false), RC_APPROVAL_TIMEOUT_MS);
        SHARED.rc.approvals.set(approvalId, (value: boolean) => finish(!!value));
        try { broadcast({ type: "rc_approval_request", id: approvalId, tool, args: params || {}, reason }); } catch { /* ignore */ }
      });
      if (!allow) throw new Error("The user denied this action: " + reason);
    }

    const id = "rc_" + randomBytes(8).toString("hex");
    const hubPort = Number(process.env.APPELLO_PARENT_PORT || PORT);
    const data: any = await new Promise<any>((resolveCmd, rejectCmd) => {
      let settled = false;
      let timer: any = null;
      const finish = (err: any, value?: any) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        SHARED.rc.waiters.delete(id);
        if (err) rejectCmd(err instanceof Error ? err : new Error(String(err)));
        else resolveCmd(value);
      };
      timer = setTimeout(() => finish(new Error("Remote control command timed out (is the desktop app armed and running?).")), RC_TIMEOUT_MS);
      SHARED.rc.waiters.set(id, {
        resolve: (value: any) => finish(null, value),
        reject: (err: any) => finish(err),
      });
      fetch(`http://127.0.0.1:${hubPort}/rc_request?token=${encodeURIComponent(TOKEN)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, tool, args: params || {}, port: PORT }),
        signal: AbortSignal.timeout(3000),
      }).then((r) => {
        if (r.ok) return;
        finish(new Error("The bridge refused the remote control request (HTTP " + r.status + ")."));
      }).catch((e: any) => {
        finish(new Error("Remote control request failed: " + String(e?.message || e)));
      });
    });

    if (tool === "rc_screen_capture") {
      const d: any = data || {};
      const details: any = { ...d };
      delete details.image;
      return {
        content: [
          { type: "image", data: d.image, mimeType: d.mimeType || "image/jpeg" },
          {
            type: "text",
            text: "Captured monitor " + d.monitor + " (" + d.width + "x" + d.height +
              ", screen " + d.screenWidth + "x" + d.screenHeight + "). Cursor at (" +
              (d.cursor?.x ?? 0) + "," + (d.cursor?.y ?? 0) + ").",
          },
        ],
        details,
      };
    }
    return {
      content: [{ type: "text", text: JSON.stringify(data ?? { ok: true }) }],
      details: data ?? {},
    };
  }

  // Sweep idle arms even when no tool is called, so an abandoned arm cannot keep
  // the desktop shell polling.
  try {
    const rcSweep = setInterval(() => {
      try { rcActiveArm(); } catch { /* ignore */ }
    }, 30000);
    rcSweep.unref?.();
  } catch { /* ignore */ }

  // ---------- /cmd dispatch ----------
  function handleCmd(rec: any) {
    const ctx = ctxRef;
    // The interactive process is the only bridge hub. Its own pi session stays
    // alive while other chats run in worker processes; switching chats only
    // changes which worker receives commands. Worker processes never run the
    // hub (they are reached over HTTP by the parent bridge).
    if (!MULTI_SESSION_CHILD) {
      if (rec.type === "switch_session") {
        const file = String(rec.file || "");
        if (!file) return;
        void hubSwitchSession(file).catch((err: any) => {
          broadcast({ type: "session_switch_error", file, message: String(err?.message || err) });
        });
        return;
      }
      if (rec.type === "new_session") {
        void hubNewSession(rec.cwd ? String(rec.cwd) : undefined).catch((err: any) => {
          broadcast({ type: "session_switch_error", file: null, message: String(err?.message || err) });
        });
        return;
      }
      if (rec.type === "open_console") {
        void openConsoleForActive().then((res) => respond("open_console", res, res.ok !== false))
          .catch((err: any) => respond("open_console", { ok: false, error: String(err?.message || err) }, false));
        return;
      }
      if (rec.type === "close_console") {
        void closeConsole("user").then((res) => respond("close_console", res))
          .catch((err: any) => respond("close_console", { ok: false, error: String(err?.message || err) }, false));
        return;
      }
      if (!PARENT_ONLY_COMMANDS.has(rec.type)) {
        let active = activeSessionFile();
        const own = parentSessionFile();
        if (active && own && !samePath(active, own)) {
          const live = sessionWorkerForFile(active);
          if (live?.file && !samePath(live.file, active)) {
            active = adoptWorkerFile(live, active);
          }
          const key = sessionKey(live?.file || active);
          if (TRANSITIONS.has(key)) {
            queueWorkerCommand(key, rec);
            return;
          }
          if (live?.ready) {
            postWorkerCmd(live, rec);
            return;
          }
          if (live) {
            queueWorkerCommand(key, rec);
            return;
          }
          if (TRANSITIONS.has(sessionKey(active))) {
            queueWorkerCommand(sessionKey(active), rec);
            return;
          }
          broadcast({ type: "session_switch_error", file: active, message: "that background chat is not running yet" });
          return;
        }
      }
    }
    switch (rec.type) {
      case "prompt":
        // Native TUI commands aren't dispatched by sendUserMessage, so handle
        // the useful ones explicitly instead of injecting them as text.
        const text = rec.message.trim();
        if (text === "/reload") {
          // reload() only exists on a command context. Use the captured one when
          // available (works even while the agent is busy); sendUserMessage alone
          // just queued text and never ran the command.
          if (cmdCtxRef && typeof cmdCtxRef.reload === "function") {
            Promise.resolve(cmdCtxRef.reload()).catch(() => {});
            return respond(rec.type, { ok: true, via: "cmdCtx" });
          }
          pi.sendUserMessage("/remote-reload", { expandPromptTemplates: true });
          return respond(rec.type, { ok: false, via: "message" });
        }
        if (text.startsWith("/name ")) {
          const name = text.slice(6).trim();
          if (name) pi.setSessionName(name);
          return respond(rec.type, null);
        }
        if (text.startsWith("!")) {
          // TUI-style bash mode from the phone: run it, echo the result back.
          // `!& command` starts it as a background job instead (own process group,
          // cancellable on its own from the session bar).
          const shellCmd = text.slice(1).trim();
          if (shellCmd.startsWith("&")) {
            const bg = shellCmd.slice(1).trim();
            if (bg) startJob(bg);
            return respond(rec.type, null);
          }
          if (shellCmd) {
            pi.exec(shellCmd, []).then((r) => {
              broadcast({
                type: "bash_result",
                command: shellCmd,
                output: [r.stdout, r.stderr].filter(Boolean).join("\n").slice(0, 20000),
                code: r.code,
              });
            }).catch((e) => broadcast({ type: "bash_result", command: shellCmd, output: String(e.message ?? e), code: 1 }));
          }
          return respond(rec.type, null);
        }
        // A fresh human prompt restarts the goal's auto-continue budget.
        if (goalActive()) { goal.turns = 0; announceGoal(); }
        // pi.sendUserMessage() lives on the ExtensionAPI itself, so prompts
        // work even before any event has handed us a ctx.
        pi.sendUserMessage(rec.message, {
          deliverAs: rec.streamingBehavior === "steer" ? "steer" : "followUp",
          expandPromptTemplates: true,
        });
        return respond(rec.type, null);

      case "prompt_image": {
        // Base64 image(s) attached from the web UI (/upload or data URL).
        // The typed text and every attached image go out as ONE user message
        // so the agent answers the picture and the text in the same turn.
        // Legacy clients send a single `data`/`mimeType` pair; accept that too.
        const imgs = Array.isArray(rec.images) && rec.images.length
          ? rec.images
          : rec.data ? [{ data: rec.data, mimeType: rec.mimeType }] : [];
        const parts: any[] = [];
        if (rec.message) parts.push({ type: "text", text: rec.message });
        for (const im of imgs) {
          if (im && typeof im.data === "string" && im.data) {
            parts.push({ type: "image", data: im.data, mimeType: im.mimeType || "image/png" });
          }
        }
        if (!parts.length) return respond(rec.type, null);
        pi.sendUserMessage(parts, {
          deliverAs: rec.streamingBehavior === "steer" ? "steer" : "followUp",
        });
        return respond(rec.type, null);
      }

      case "prompt_clipboard":
        // Attach the newest TUI clipboard paste (pi-clipboard-*.png in TEMP),
        // so pasting an image in the terminal and sending from the phone works.
        newestClipboardImage().then((img) => {
          const content: any[] = [{ type: "text", text: rec.message || "" }];
          if (img) content.push(img);
          pi.sendUserMessage(content, { deliverAs: rec.streamingBehavior === "steer" ? "steer" : "followUp" });
        });
        return respond(rec.type, null);

      case "abort":
        ctx?.abort();
        return respond(rec.type, null);

      case "compact":
        ctx?.compact();
        return respond(rec.type, null);

      case "new_session":
        // newSession() only exists on command contexts, and sendUserMessage()
        // only exists on the pi API (not on the event context), so dispatch the
        // registered /remote-new command through pi.
        pi.sendUserMessage("/remote-new", { expandPromptTemplates: true });
        return respond(rec.type, null);

      case "switch_session": {
        // Same shape: switchSession() lives on the COMMAND context that a
        // registered command handler receives, so the click dispatches
        // /remote-switch and the path rides in pendingSwitch.
        const file = String(rec.file || "");
        if (!file) return respond(rec.type, null);
        pendingSwitch = file;
        pi.sendUserMessage("/remote-switch", { expandPromptTemplates: true });
        return respond(rec.type, null);
      }

      case "delete_session": {
        // Removes the .jsonl from disk. Refuse anything outside the pi sessions
        // tree, and refuse the session this process is currently running.
        const raw = String(rec.file || "");
        const base = resolve(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"), "sessions");
        const target = resolve(raw);
        const inside = samePath(target, base) || target.toLowerCase().startsWith((base + sep).toLowerCase());
        if (!raw.toLowerCase().endsWith(".jsonl") || !inside) {
          broadcast({ type: "session_delete_error", file: raw, message: "refusing to delete outside the pi sessions folder" });
          return respond(rec.type, null);
        }
        const liveWorker = WORKERS.get(sessionKey(target));
        const activeLive = samePath(activeSessionFile(), target) || samePath(parentSessionFile(), target);
        if (liveWorker && activeLive) {
          broadcast({ type: "session_delete_error", file: target, message: "that chat is still live - switch to another chat first" });
          return respond(rec.type, null);
        }
        if (!liveWorker && ctxRef && samePath(ctxRef.sessionManager.getSessionFile(), target)) {
          broadcast({ type: "session_delete_error", file: target, message: "that chat is still live - switch to another chat first" });
          return respond(rec.type, null);
        }
        if (liveWorker) stopWorker(liveWorker);
        unlinkP(target)
          .then(() => broadcast({ type: "session_deleted", file: target }))
          .catch((e: any) => broadcast({ type: "session_delete_error", file: target, message: String(e?.message ?? e) }));
        return respond(rec.type, null);
      }

      case "pick_folder": {
        // Native Windows folder picker so the New workspace dialog never waits on
        // a typed path. Responds once the picker closes; cancel yields an empty path.
        const ps = spawn(
          "powershell.exe",
          [
            "-NoProfile", "-STA", "-Command",
            "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'Choose the workspace folder'; $d.ShowNewFolderButton = $true; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }",
          ],
          { windowsHide: true },
        );
        let out = "";
        ps.stdout?.on("data", (chunk: Buffer) => { out += chunk.toString("utf8"); });
        ps.stderr?.on("data", () => { /* picker noise */ });
        const timer = setTimeout(() => { try { ps.kill(); } catch { /* ignore */ } }, 300000);
        ps.on("exit", () => { clearTimeout(timer); respond(rec.type, { path: out.trim() }); });
        ps.on("error", () => { clearTimeout(timer); respond(rec.type, { path: "", error: "folder picker failed to start" }, false); });
        return;
      }

      case "add_workspace": {
        const name = String(rec.name || "").trim();
        const path = String(rec.path || "").trim();
        if (!name || !path) return respond(rec.type, { ok: false, error: "Name and path are both required" }, false);
        const dir = resolve(path);
        try { mkdirSync(dir, { recursive: true }); }
        catch (e: any) { return respond(rec.type, { ok: false, error: String(e?.message ?? e) }, false); }
        addWorkspace(name, dir);
        // Give the new workspace a chat right away: a header-only session file
        // makes the sidebar group appear without waiting for a worker to boot.
        // Opening the chat later spawns its worker from the header cwd.
        let sessionFile: string | null = null;
        try {
          const sessDir = join(AGENT_DIR, "sessions", "--" + dir.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-") + "--");
          mkdirSync(sessDir, { recursive: true });
          const sid = "appello-" + Date.now().toString(36) + "-" + randomBytes(3).toString("hex");
          sessionFile = join(sessDir, `${new Date().toISOString().replace(/[:.]/g, "-")}_${sid}.jsonl`);
          writeFileSync(sessionFile, JSON.stringify({ type: "session", version: 3, id: sid, timestamp: new Date().toISOString(), cwd: dir }) + "\n");
        } catch { /* the chat can still be created when first opened */ }
        // Place the user in the new workspace: a fresh chat rooted there.
        if (!MULTI_SESSION_CHILD && sessionFile) void hubSwitchSession(sessionFile).catch((err: any) => {
          broadcast({ type: "session_switch_error", file: sessionFile, message: String(err?.message || err) });
        });
        return respond(rec.type, { ok: true, name, path: dir, sessionFile });
      }

      case "remove_workspace": {
        const name = String(rec.name || "").trim();
        const list = readWorkspaces();
        const i = list.findIndex((w) => w.name === name);
        if (i < 0) return respond(rec.type, { ok: false, error: "no workspace named " + name }, false);
        const [gone] = list.splice(i, 1);
        try { writeFileSync(WORKSPACES_FILE, JSON.stringify(list, null, 2)); } catch { /* ignore */ }
        return respond(rec.type, { ok: true, name: gone.name });
      }

      case "get_workspaces":
        return respond(rec.type, { workspaces: readWorkspaces() });

      case "get_state":
        tagLegacyJobs(ctx);
        return respond(
          rec.type,
          ctx
            ? stateOf(ctx)
            : { model: null, thinkingLevel: pi.getThinkingLevel(), sessionFile: null, isStreaming: false, teamwork: teamworkEnabled() },
        );

      case "get_messages":
        return respond(rec.type, { messages: ctx ? messagesOf(ctx) : [], rid: rec.rid == null ? null : rec.rid });

      case "get_tools": {
        const anyPi = pi as any;
        const active = typeof anyPi.getActiveTools === "function" ? anyPi.getActiveTools() : [];
        const all = typeof anyPi.getAllTools === "function" ? anyPi.getAllTools().map((t: any) => t.name || t) : active;
        return respond(rec.type, { active, all });
      }

      case "get_commands": {
        const commands = pi
          .getCommands()
          .filter((c) => !c.name.startsWith("remote-"))
          .map((c) => ({ name: c.name, description: c.description, source: c.source }));
        return respond(rec.type, { commands });
      }

      case "get_available_thinking_levels":
        return respond(rec.type, { levels: ["off", "minimal", "low", "medium", "high", "xhigh"] });

      case "get_available_models": {
        // Refresh provider catalogs before listing: dynamic providers (the
        // local-models extension discovers whatever is running on this PC) only
        // publish their models during a refresh. Bounded so a dead local
        // server can never hang the menu; on failure the current snapshot wins.
        void (async () => {
          const registry: any = ctx?.modelRegistry;
          if (registry && typeof registry.refresh === "function") {
            const signal = typeof AbortSignal !== "undefined" && (AbortSignal as any).timeout
              ? (AbortSignal as any).timeout(MODEL_REFRESH_TIMEOUT_MS)
              : undefined;
            try {
              await Promise.race([
                registry.refresh(signal ? { signal } : {}),
                new Promise((resolve) => setTimeout(resolve, MODEL_REFRESH_TIMEOUT_MS + 500)),
              ]);
            } catch { /* keep whatever the registry already had */ }
          }
          // Same rule as the TUI /model picker: only models whose provider has
          // working credentials ("Only showing models from configured providers").
          const hiddenProviders = readHiddenProviderIds();
          const models = (ctx?.modelRegistry.getAvailable() ?? []).filter((m: any) => !hiddenProviders.has(String(m?.provider ?? ""))).map((m) => {
            const provider = (m as any).provider;
            let providerName = provider;
            try { providerName = ctx?.modelRegistry.getProviderDisplayName(provider) || provider; } catch { /* older pi */ }
            return { id: m.id, name: m.name, provider, providerName, reasoning: !!(m as any).reasoning };
          });
          respond(rec.type, { models });
        })();
        return;
      }

      case "get_session_stats":
        return respond(rec.type, {
          contextUsage: ctx?.getContextUsage() ?? null,
          thinkingLevel: pi.getThinkingLevel(),
        });

      case "set_thinking_level":
        pi.setThinkingLevel(rec.level);
        broadcast({ type: "thinking_level_select", level: rec.level });
        return respond(rec.type, null);

      case "set_teamwork": {
        const want = !!rec.enabled;
        const before = teamworkEnabled();
        const res = setTeamwork(want);
        if (!res.ok) return respond(rec.type, { ok: false, enabled: before, error: res.error }, false);
        const reloading = want !== before;
        respond(rec.type, { ok: true, enabled: want, reloading });
        broadcast({ type: "teamwork", enabled: want });
        if (reloading) scheduleTeamworkReload();
        return;
      }

      case "get_compact_thresholds":
        return respond(rec.type, { ok: true, ...readCompactThresholdState() });

      case "set_compact_threshold": {
        const provider = String(rec.provider || "").trim();
        const modelId = String(rec.modelId || "").trim();
        const key = provider && modelId ? provider + "/" + modelId : "";
        if (!key) return respond(rec.type, { ok: false, error: "Active model is unknown." }, false);
        const clear = rec.threshold === null || rec.threshold === undefined || rec.threshold === "" || rec.threshold === "default";
        let value: number | null = null;
        if (!clear) {
          const n = Number(rec.threshold);
          if (!Number.isFinite(n) || Math.round(n) !== n || n < COMPACT_THRESHOLD_MIN || n > COMPACT_THRESHOLD_MAX) {
            return respond(rec.type, { ok: false, error: `Threshold must be a whole number from ${COMPACT_THRESHOLD_MIN} to ${COMPACT_THRESHOLD_MAX}.` }, false);
          }
          value = n;
        }
        const loaded = readJsonObjectFile(AGENT_AUTO_COMPACT);
        if (!loaded.ok) return respond(rec.type, { ok: false, error: loaded.error || "Cannot read pi-auto-compact.json" }, false);
        const data = loaded.data;
        const existing = data.modelThresholds && typeof data.modelThresholds === "object" && !Array.isArray(data.modelThresholds)
          ? { ...(data.modelThresholds as Record<string, unknown>) }
          : {};
        if (clear) delete existing[key]; else existing[key] = value;
        if (Object.keys(existing).length) data.modelThresholds = existing;
        else delete data.modelThresholds;
        try {
          writeJsonObjectFile(AGENT_AUTO_COMPACT, data);
        } catch (e: any) {
          return respond(rec.type, { ok: false, error: String(e?.message ?? e) }, false);
        }
        const state = readCompactThresholdState();
        respond(rec.type, { ok: true, key, threshold: value, ...state });
        broadcast({ type: "compact_thresholds", ...state });
        return;
      }

      case "set_model": {
        const m = ctx?.modelRegistry.find(rec.provider, rec.modelId);
        if (m) pi.setModel(m).then((ok) => respond(rec.type, { ok }));
        else respond(rec.type, { ok: false }, false);
        return;
      }

      case "cycle_model": {
        const list = ctx?.modelRegistry.getAvailable() ?? [];
        if (!list.length || !ctx?.model) return respond(rec.type, null);
        const i = list.findIndex((m) => m.id === ctx.model!.id && (m as any).provider === (ctx.model as any).provider);
        const next = list[(i + 1) % list.length];
        pi.setModel(next);
        return respond(rec.type, null);
      }

      case "cycle_thinking_level": {
        const levels = ["off", "minimal", "low", "medium", "high", "xhigh"];
        const cur = pi.getThinkingLevel();
        const i = levels.indexOf(cur);
        const next = levels[(i + 1) % levels.length];
        pi.setThinkingLevel(next as any);
        broadcast({ type: "thinking_level_select", level: next });
        return respond(rec.type, null);
      }

      case "get_settings_state": {
        if (!ctx) return respond(rec.type, { ok: false, error: "Bridge context is not ready yet." });
        const snapshot = modelSettingsSnapshot(ctx);
        return respond(rec.type, { ok: true, ...snapshot, settings: pi.getSettings() });
      }

      case "set_api_key": {
        if (!ctx) return respond(rec.type, { ok: false, error: "Bridge context is not ready yet." });
        const providerId = String(rec.providerId || "").trim();
        if (!MODEL_PROVIDER_ID_RE.test(providerId)) return respond(rec.type, { ok: false, error: "Invalid provider ID." });
        const clear = !!rec.clear;
        const key = String(rec.apiKey || "").trim();
        if (!clear && !key) return respond(rec.type, { ok: false, error: "API key is required." });
        const result = clear ? removeStoredApiKey(providerId) : writeStoredApiKey(providerId, key);
        if (!result.ok) return respond(rec.type, { ok: false, error: result.error || "Could not save the API key." });
        void (async () => {
          await refreshModelRegistry(ctx);
          broadcast({ type: "model_settings_changed" });
          respond(rec.type, { ok: true, providerId, cleared: clear });
        })();
        return;
      }

      case "save_provider": {
        if (!ctx) return respond(rec.type, { ok: false, error: "Bridge context is not ready yet." });
        const providerId = String(rec.providerId || rec.id || "").trim();
        if (!MODEL_PROVIDER_ID_RE.test(providerId)) return respond(rec.type, { ok: false, error: "Provider ID must start with a lowercase letter and use lowercase letters, digits, dots, dashes or underscores." });
        const custom = !!rec.custom;
        const sanitized = sanitizeModelDefinitions(rec.models);
        if (!sanitized.ok) return respond(rec.type, { ok: false, error: sanitized.error || "Invalid models." });
        const modelsFile = readJsonObjectFile(AGENT_MODELS);
        if (!modelsFile.ok) return respond(rec.type, { ok: false, error: "Cannot read models.json: " + modelsFile.error });
        const authFile = readJsonObjectFile(AGENT_AUTH);
        if (!authFile.ok) return respond(rec.type, { ok: false, error: "Cannot read auth.json: " + authFile.error });
        const modelsData = modelsFile.data;
        if (!modelsData.providers || typeof modelsData.providers !== "object" || Array.isArray(modelsData.providers)) modelsData.providers = {};
        const authData = authFile.data;
        let authChanged = false;
        const apiKey = String(rec.apiKey || "").trim();
        if (apiKey) {
          authData[providerId] = { type: "api_key", key: apiKey };
          authChanged = true;
        } else if (rec.clearApiKey && authData[providerId]?.type === "api_key") {
          delete authData[providerId];
          authChanged = true;
        }
        const existing = modelsData.providers[providerId] && typeof modelsData.providers[providerId] === "object" ? modelsData.providers[providerId] : {};
        const nextCfg: any = { ...existing };
        if (custom) {
          const baseUrl = String(rec.baseUrl || "").trim();
          const api = String(rec.api || "").trim();
          const name = String(rec.name || "").trim();
          if (!/^https?:\/\//i.test(baseUrl)) return respond(rec.type, { ok: false, error: "Base URL must start with http:// or https://." });
          if (!MODEL_APIS.includes(api)) return respond(rec.type, { ok: false, error: "Unsupported API protocol." });
          nextCfg.baseUrl = baseUrl;
          nextCfg.api = api;
          if (name) nextCfg.name = name;
          else delete nextCfg.name;
          if (sanitized.models && sanitized.models.length) {
            nextCfg.models = mergeConfiguredModels(sanitized.models, Array.isArray(existing.models) ? existing.models : []);
          } else {
            delete nextCfg.models;
          }
          modelsData.providers[providerId] = nextCfg;
        } else if (rec.models !== undefined) {
          const merged = mergeConfiguredModels(sanitized.models || [], Array.isArray(existing.models) ? existing.models : []);
          if (merged.length) nextCfg.models = merged;
          else delete nextCfg.models;
          if (Object.keys(nextCfg).length) modelsData.providers[providerId] = nextCfg;
          else delete modelsData.providers[providerId];
        }
        if (Array.isArray(modelsData.appelloHiddenProviders)) {
          const hidden = modelsData.appelloHiddenProviders.map((id: any) => String(id)).filter((id: string) => id && id !== providerId);
          if (hidden.length) modelsData.appelloHiddenProviders = hidden;
          else delete modelsData.appelloHiddenProviders;
        }
        try {
          writeJsonObjectFile(AGENT_MODELS, modelsData);
          if (authChanged) writeJsonObjectFile(AGENT_AUTH, authData);
        } catch (e: any) {
          return respond(rec.type, { ok: false, error: String(e?.message ?? e) });
        }
        void (async () => {
          await refreshModelRegistry(ctx);
          broadcast({ type: "model_settings_changed" });
          respond(rec.type, { ok: true, providerId });
        })();
        return;
      }

      case "delete_provider": {
        if (!ctx) return respond(rec.type, { ok: false, error: "Bridge context is not ready yet." });
        const providerId = String(rec.providerId || "").trim();
        const modelsFile = readJsonObjectFile(AGENT_MODELS);
        const authFile = readJsonObjectFile(AGENT_AUTH);
        if (!modelsFile.ok) return respond(rec.type, { ok: false, error: "Cannot read models.json: " + modelsFile.error });
        const hasModelsConfig = !!(modelsFile.data.providers && modelsFile.data.providers[providerId]);
        const authEntry = authFile.ok ? authFile.data[providerId] : null;
        const hasStoredApiKey = !!(authEntry && typeof authEntry === "object" && authEntry.type === "api_key");
        const hidden = new Set<string>(
          (Array.isArray(modelsFile.data.appelloHiddenProviders) ? modelsFile.data.appelloHiddenProviders : [])
            .map((id: any) => String(id)).filter(Boolean),
        );
        hidden.add(providerId);
        const nextModels = { ...modelsFile.data };
        if (hasModelsConfig) delete nextModels.providers[providerId];
        nextModels.appelloHiddenProviders = Array.from(hidden).sort();
        try {
          writeJsonObjectFile(AGENT_MODELS, nextModels);
        } catch (e: any) { return respond(rec.type, { ok: false, error: String(e?.message ?? e) }); }
        if (hasStoredApiKey) {
          try {
            delete authFile.data[providerId];
            writeJsonObjectFile(AGENT_AUTH, authFile.data);
          } catch { /* best effort */ }
        }
        void (async () => {
          await refreshModelRegistry(ctx);
          broadcast({ type: "model_settings_changed" });
          respond(rec.type, { ok: true, providerId });
        })();
        return;
      }

      case "fetch_provider_models": {
        const api = String(rec.api || "openai-completions");
        const providerId = String(rec.providerId || "").trim();
        let baseUrl = String(rec.baseUrl || "").trim();
        const rawKey = String(rec.apiKey || "").trim();
        void (async () => {
          try {
            let key = rawKey;
            if (!key && providerId && ctx) {
              try { key = (await ctx.modelRegistry.getApiKeyForProvider(providerId)) || ""; } catch { /* ignore */ }
            }
            if (!baseUrl && ctx) {
              try {
                const p = ctx.modelRegistry.getProvider(providerId);
                baseUrl = p?.baseUrl || "";
              } catch { /* ignore */ }
              if (!baseUrl) {
                try {
                  const m = (ctx.modelRegistry.getAll() || []).find((model: any) => model.provider === providerId);
                  baseUrl = typeof m?.baseUrl === "string" ? m.baseUrl : "";
                } catch { /* ignore */ }
              }
            }
            let models = await fetchProviderModels(api, baseUrl, key);
            if (providerId && ctx) {
              const known = new Set<string>();
              try {
                for (const m of (ctx.modelRegistry.getAll() || [])) {
                  if (m.provider === providerId) known.add(String(m.id));
                }
              } catch { /* optional */ }
              if (known.size) models = models.filter((m: any) => !known.has(String(m.id)));
            }
            respond(rec.type, { ok: true, models });
          } catch (e: any) {
            respond(rec.type, { ok: false, error: String(e?.message ?? e) });
          }
        })();
        return;
      }

      case "open_config_file": {
        const file = rec.file === "auth" ? AGENT_AUTH : rec.file === "settings" ? AGENT_SETTINGS : AGENT_MODELS;
        try {
          openConfigFile(file);
          return respond(rec.type, { ok: true, path: file });
        } catch (e: any) {
          return respond(rec.type, { ok: false, error: String(e?.message ?? e) });
        }
      }

      case "get_settings":
        return respond(rec.type, { settings: pi.getSettings() });

      case "get_scoped_models":
        return respond(rec.type, {
          scoped: (ctx?.scopedModels ?? []).map((s) => ({
            name: s.model?.name,
            id: s.model?.id,
            provider: (s.model as any)?.provider,
            thinkingLevel: s.thinkingLevel ?? null,
          })),
        });

      case "get_theme":
        return respond(rec.type, currentThemeState(ctx));

      case "get_themes": {
        const themes = ctx
          ? ctx.ui.getAllThemes().map((t) => themePaletteFor(ctx, t.name)).filter(Boolean)
          : [];
        return respond(rec.type, { themes, current: currentThemeState(ctx) });
      }

      case "set_theme": {
        const r = ctx ? ctx.ui.setTheme(rec.name) : { success: false };
        if (!r || !(r as any).success) return respond(rec.type, r || { success: false });
        const state = currentThemeState(ctx);
        broadcast({ type: "theme_changed", ...state });
        return respond(rec.type, { ...(r as any), ...state });
      }

      case "get_changelog": {
        // Show Appello Harness's own changelog from the GitHub repository, not
        // pi's bundled CHANGELOG.md. Fall back to a local copy when offline.
        void (async () => {
          const local = resolve(WEB_DIR, "..", "CHANGELOG.md");
          const urls = [
            "https://raw.githubusercontent.com/Darktenebr01/appello-harness/main/CHANGELOG.md",
          ];
          let text = "";
          let source = "";
          for (const url of urls) {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 4000);
            try {
              const res = await fetch(url, { signal: ctrl.signal, headers: { "user-agent": "appello-harness" } });
              if (res.ok) {
                const body = await res.text();
                if (body.trim()) { text = body; source = url; break; }
              }
            } catch { /* try next source */ }
            finally { clearTimeout(timer); }
          }
          if (!text.trim()) {
            try {
              text = await readFileP(local, "utf-8");
              if (text.trim()) source = "local";
            } catch { /* no local copy */ }
          }
          const ok = !!text.trim();
          respond(rec.type, {
            text: ok ? text.slice(0, 20000) : "(could not load the Appello Harness changelog from GitHub)",
            source,
          });
        })();
        return;
      }

      case "get_tree": {
        const leafId = ctx?.sessionManager.getLeafId();
        const entries = ctx ? ctx.sessionManager.getTree() ?? [] : [];
        return respond(rec.type, {
          entries: entries.map((e: any) => {
            let label = e.type ?? "entry";
            const msg = e.message;
            if (msg && msg.role) {
              const icon = msg.role === "user" ? "\u{1F464}" : msg.role === "assistant" ? "\u{1F916}" : "\u{1F9F0}";
              const txt =
                typeof msg.content === "string"
                  ? msg.content
                  : Array.isArray(msg.content)
                    ? msg.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join(" ")
                    : "";
              label = icon + " " + (txt.trim().slice(0, 80) || "(non-text)");
            }
            return { id: e.id, parentId: e.parentId ?? null, label, current: e.id === leafId };
          }),
        });
      }

      case "navigate_tree":
        // navigateTree() is command-context only, like switchSession().
        pendingTree = String(rec.targetId || "");
        ctxRef = undefined; // this ctx goes stale after a tree move
        pi.sendUserMessage("/remote-tree", { expandPromptTemplates: true });
        return respond(rec.type, null);

      case "fork":
        pendingFork = { id: String(rec.entryId || ""), position: rec.position === "at" ? "at" : "before" };
        ctxRef = undefined; // stale after a fork
        pi.sendUserMessage("/remote-fork", { expandPromptTemplates: true });
        return respond(rec.type, null);

      case "quit":
        ctxRef?.shutdown();
        return respond(rec.type, null);

      case "trust": {
        const resolve = pendingTrust;
        pendingTrust = null;
        resolve?.({ trusted: rec.decision });
        return respond(rec.type, null);
      }

      case "extension_ui_response": {
        const resolve = pendingUi.get(rec.id);
        if (resolve) { resolve(rec.value); pendingUi.delete(rec.id); }
        return respond(rec.type, null);
      }

      case "permission_response": {
        const id = String(rec.id || "");
        const pending = pendingPermissions.get(id);
        if (pending) {
          pendingPermissions.delete(id);
          pending.resolve(!!rec.allow);
          sendTransient({ type: "permission_resolved", id, allow: !!rec.allow });
        }
        return respond(rec.type, { ok: !!pending });
      }

      case "rename_session": {
        const name = String(rec.name || "").trim();
        if (!name) return respond("rename_session", null, false);
        pi.setSessionName(name);
        broadcast({ type: "session_renamed", name, file: ctxRef?.sessionManager.getSessionFile() || null });
        return respond("rename_session", { ok: true, name });
      }
      case "get_memory": {
        // Context / memory files pi loads into the system prompt: AGENTS.md,
        // AGENTS.override.md, CLAUDE.md (and a MEMORY.md if present) from the
        // global agent dir and every ancestor of the workspace.
        collectMemory()
          .then((r) => {
            // Also surface the current Session Memory archive first; the
            // Active memory dialog is the human-readable view of what the
            // model receives (and the full archive it can read on demand).
            try {
              const info = readSessionMemoryInfo(ctx);
              const p = info.memoryPath;
              if (p && existsSync(p)) {
                const content = readFileSync(p, "utf8");
                const st = statSync(p);
                r.files = Array.isArray(r.files) ? r.files : [];
                r.files.unshift({
                  name: "Current session memory archive",
                  path: p,
                  scope: "session",
                  content,
                  size: content.length,
                  mtime: st.mtimeMs,
                });
              }
            } catch { /* fall back to AGENTS/CLAUDE memory files */ }
            respond("get_memory", r);
          })
          .catch((e: any) => respond("get_memory", { files: [], error: String(e?.message ?? e) }, false));
        return;
      }
      case "get_session_memory": {
        return respond(rec.type, readSessionMemoryInfo(ctx));
      }
      case "set_session_memory": {
        const info = setSessionMemoryEnabled(ctx, rec.enabled !== false);
        respond(rec.type, info);
        broadcast({ type: "session_memory", ...info });
        return;
      }
      case "set_session_memory_autocarry": {
        const info = setSessionMemoryAutocarry(ctx, rec.enabled !== false);
        respond(rec.type, info);
        broadcast({ type: "session_memory", ...info });
        return;
      }
      case "rc_arm": {
        // Worker side of POST /rc_arm: the hub validated the nonce, adopt the arm
        // so this process does not refuse its own rc_* tools.
        const now = Date.now();
        SHARED.rc.arm = {
          nonce: String(rec.nonce || ""),
          sessionFile: rec.sessionFile || activeSessionFile(),
          at: now,
          last: now,
          steps: 0,
        };
        SHARED.rc.queue.length = 0;
        SHARED.rc.inflight.clear();
        return;
      }
      case "rc_disarm": {
        rcClear("user");
        return;
      }
      case "rc_result": {
        const waiter = SHARED.rc.waiters.get(String(rec.id));
        SHARED.rc.waiters.delete(String(rec.id));
        if (!waiter) return;
        if (rec.ok) waiter.resolve(rec.data);
        else waiter.reject(new Error(String(rec.error || "remote control command failed")));
        return;
      }
      case "rc_approval": {
        const ack = SHARED.rc.approvals.get(String(rec.id));
        if (ack) {
          SHARED.rc.approvals.delete(String(rec.id));
          ack(!!rec.allow);
        }
        return;
      }
      case "get_skills": {
        // Read the skill roots pi loads from (custom / user-agents / project-agents)
        // and return SKILL.md contents for the Active skills panel.
        collectSkills()
          .then((res) => respond("get_skills", { skills: res.skills, roots: res.roots, at: Date.now(), cwd: res.cwd }))
          .catch((e: any) => respond("get_skills", { skills: [], error: String(e?.message ?? e) }, false));
        return;
      }
      case "open_url": {
        // Open a URL in the PC's default browser (the tools panel's "Browser" card).
        const raw = String(rec.url || "").trim();
        const url = /^https?:\/\//i.test(raw) ? raw : raw ? "https://" + raw : "";
        if (!url) return respond("open_url", null, false);
        try {
          if (process.platform === "win32") {
            spawn("cmd.exe", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true }).unref();
          } else if (process.platform === "darwin") {
            spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
          } else {
            spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
          }
          return respond("open_url", { ok: true, url });
        } catch (e: any) {
          return respond("open_url", { ok: false, message: String(e?.message ?? e) }, false);
        }
      }
      case "open_terminal": {
        // "New terminal" card / Ctrl+`: open a real terminal window at the
        // workspace folder (Windows Terminal when installed, plain cmd otherwise).
        const launch = (dir: string) => {
          try {
            if (process.platform === "win32") {
              const wt = spawn("wt.exe", ["-d", dir, "cmd.exe"], { detached: true, stdio: "ignore", windowsHide: false });
              wt.on("error", () => {
                // no Windows Terminal: ask cmd's start to open a new console window in dir
                try {
                  spawn("cmd.exe", ["/c", "start", "cmd.exe", "/K", "cd", "/d", dir], { detached: true, stdio: "ignore", windowsHide: false }).unref();
                } catch { /* ignore */ }
              });
              wt.unref();
            } else if (process.platform === "darwin") {
              spawn("open", ["-a", "Terminal", dir], { detached: true, stdio: "ignore" }).unref();
            } else {
              spawn("x-terminal-emulator", [], { cwd: dir, detached: true, stdio: "ignore" }).unref();
            }
            respond("open_terminal", { ok: true, dir });
          } catch (e: any) {
            respond("open_terminal", { ok: false, message: String(e?.message ?? e) }, false);
          }
        };
        if (rec.dir) { launch(String(rec.dir)); return; }
        currentCwd().then(launch).catch((e: any) => respond("open_terminal", { ok: false, message: String(e?.message ?? e) }, false));
        return;
      }
      case "open_folder": {
        // Reveal the session workspace in the OS file manager. handleCmd is not
        // async, so the cwd lookup is resolved in a .then() instead of await.
        const open = (dir: string) => {
          try {
            if (process.platform === "win32") {
              spawn("explorer", [dir], { detached: true, stdio: "ignore" }).unref();
            } else if (process.platform === "darwin") {
              spawn("open", [dir], { detached: true, stdio: "ignore" }).unref();
            } else {
              spawn("xdg-open", [dir], { detached: true, stdio: "ignore" }).unref();
            }
            respond("open_folder", { ok: true, dir });
          } catch (e: any) {
            respond("open_folder", { ok: false, message: String(e?.message ?? e) }, false);
          }
        };
        if (rec.dir) { open(String(rec.dir)); return; }
        currentCwd().then(open).catch((e: any) => respond("open_folder", { ok: false, message: String(e?.message ?? e) }, false));
        return;
      }
      case "open_path": {
        // Clicked path in a chat message: open the file/folder in its default
        // app, or reveal it in the file manager (reveal = open its containing
        // folder with the item selected).
        const raw = String(rec.path || "").trim().replace(/^["']+|["']+$/g, "");
        if (!raw) return respond(rec.type, { ok: false, error: "No path given" }, false);
        const target = resolveUserPath(raw);
        if (!existsSync(target)) return respond(rec.type, { ok: false, error: "Not found: " + target }, false);
        const reveal = rec.reveal === true;
        let isDir = false;
        try { isDir = statSync(target).isDirectory(); } catch { /* treat as file */ }
        try {
          if (process.platform === "win32") {
            if (reveal) {
              spawn("explorer", ['/select,"' + target + '"'], { detached: true, stdio: "ignore" }).unref();
            } else if (isDir) {
              spawn("explorer", [target], { detached: true, stdio: "ignore" }).unref();
            } else {
              spawn("cmd", ["/c", "start", "", target], { detached: true, stdio: "ignore", windowsHide: true }).unref();
            }
          } else if (process.platform === "darwin") {
            spawn("open", reveal ? ["-R", target] : [target], { detached: true, stdio: "ignore" }).unref();
          } else {
            spawn("xdg-open", [reveal ? dirname(target) : target], { detached: true, stdio: "ignore" }).unref();
          }
          respond(rec.type, { ok: true, path: target, reveal, isDir });
        } catch (e: any) {
          respond(rec.type, { ok: false, error: String(e?.message ?? e) }, false);
        }
        return;
      }
      case "job_start": {
        const command = String(rec.command || "").trim();
        if (!command) return respond("job_start", null, false);
        const job = startJob(command, rec.cwd ? String(rec.cwd) : undefined);
        return respond("job_start", publicJob(job));
      }
      case "job_list": {
        const nonce = rec.nonce;
        if (MULTI_SESSION_CHILD) return respond("job_list", { jobs: [...jobs.values()].map(publicJob), nonce, scope: "local" });
        void collectAllJobs()
          .then((list) => respond("job_list", { jobs: list, nonce, scope: "all" }))
          .catch(() => respond("job_list", { jobs: [...jobs.values()].map(publicJob), nonce, scope: "local" }));
        return;
      }
      case "get_launchers": {
        if (MULTI_SESSION_CHILD) return respond("get_launchers", launchersState());
        void collectAllJobs()
          .then((all) => respond("get_launchers", launchersState(all)))
          .catch(() => respond("get_launchers", launchersState()));
        return;
      }
      case "launcher_start": {
        const result = startLauncher(String(rec.name || ""));
        return respond("launcher_start", result, !!(result as any).ok);
      }
      case "launcher_stop": {
        const name = String(rec.name || "");
        if (MULTI_SESSION_CHILD) {
          const result = stopLauncher(name);
          return respond("launcher_stop", result, !!(result as any).ok);
        }
        void (async () => {
          const full = launcherPath(name);
          const local = stopLauncher(name);
          if (!(local as any).ok) { respond("launcher_stop", local, false); return; }
          let killed = Number((local as any).killed) || 0;
          if (full) {
            const all = await collectAllJobs();
            const runningElsewhere = all.filter((j: any) => j && j.status === "running" && j.launcher === full).length;
            await postJobsCommandToWorkers({ type: "launcher_stop", name });
            killed += runningElsewhere;
          }
          respond("launcher_stop", { ok: true, name, killed }, true);
        })().catch(() => respond("launcher_stop", { ok: false, error: "Could not stop launcher" }, false));
        return;
      }
      case "add_launcher": {
        const result = addLauncher(String(rec.name || ""), rec.data);
        return respond("add_launcher", result, !!(result as any).ok);
      }
      case "crew_list": {
        // Teamwork panel: pi-crew owns these files, the bridge only reads them.
        Promise.resolve(activeCrewCwd())
          .then((cwd) => readCrewRuns(cwd))
          .then((runs) => respond("crew_list", { runs }))
          .catch((e: any) => respond("crew_list", { runs: [], error: String(e?.message ?? e) }));
        return;
      }
      case "crew_clear": {
        // "Clear" in the teamwork panel: remove finished run folders (state and
        // artifacts) so the list does not grow forever. A run that is still
        // active is never touched.
        const runId = rec.runId ? String(rec.runId) : "";
        Promise.resolve(activeCrewCwd())
          .then((cwd) => clearCrewRuns(cwd, runId))
          .then((res) => respond("crew_clear", res))
          .catch((e: any) => respond("crew_clear", { ok: false, removed: [], skipped: [], error: String(e?.message ?? e) }, false));
        return;
      }
      case "job_kill": {
        const id = String(rec.id || "");
        if (MULTI_SESSION_CHILD) return respond("job_kill", { killed: killJob(id) });
        void (async () => {
          let killed = jobs.get(id)?.status === "running" ? killJob(id) : false;
          if (!killed) {
            const all = await collectAllJobs();
            const target = all.find((j: any) => j && j.id === id);
            if (target) {
              await postJobsCommandToWorkers({ type: "job_kill", id });
              killed = target.status === "running";
            }
          }
          respond("job_kill", { killed });
        })().catch(() => respond("job_kill", { killed: false }));
        return;
      }
      case "get_todos": {
        if (ctxRef) syncTodosFromSession(ctxRef);
        return respond(rec.type, { todos: publicTodos() });
      }
      case "get_permission": {
        if (ctxRef) syncPermissionFromSession(ctxRef);
        return respond(rec.type, { mode: permissionMode, label: permissionLabel(permissionMode) });
      }
      case "set_permission": {
        permissionMode = normalizePermissionMode(rec.mode);
        try {
          (pi as any).appendEntry?.(PERMISSION_CUSTOM_TYPE, { mode: permissionMode });
        } catch { /* keep the in-memory mode if persistence is unavailable */ }
        publishPermission();
        return respond(rec.type, { mode: permissionMode, label: permissionLabel(permissionMode) });
      }
      case "get_goal":
        return respond("get_goal", { goal: publicGoal() });
      case "set_goal":
        setGoal(String(rec.text || ""));
        return respond("set_goal", { goal: publicGoal() });
      case "pause_goal":
        pauseGoal(!!rec.paused);
        return respond("pause_goal", { goal: publicGoal() });
      case "clear_goal":
        clearGoal();
        return respond("clear_goal", { goal: publicGoal() });
      case "job_clear": {
        const sessionFile = rec.sessionFile === undefined ? undefined : String(rec.sessionFile || "");
        if (MULTI_SESSION_CHILD) {
          clearLocalJobs(sessionFile);
          return respond("job_clear", { jobs: [...jobs.values()].map(publicJob), scope: "local" });
        }
        void (async () => {
          clearLocalJobs(sessionFile);
          await postJobsCommandToWorkers({ type: "job_clear", sessionFile });
          const list = await collectAllJobs();
          respond("job_clear", { jobs: list, scope: "all" });
        })().catch(() => respond("job_clear", { jobs: [...jobs.values()].map(publicJob), scope: "local" }));
        return;
      }

      case "get_automations":
        return respond(rec.type, {
          ok: true,
          automations: publicAutomations(),
          now: Date.now(),
          currentCwd: ctxRef?.cwd || "",
          workspaces: readWorkspaces(),
        });
      case "create_automation": {
        try {
          const task = createAutomationFromInput(rec.task || rec);
          return respond(rec.type, { ok: true, task: publicAutomation(task), automations: publicAutomations() });
        } catch (e: any) {
          return respond(rec.type, { ok: false, error: String(e?.message ?? e) }, false);
        }
      }
      case "update_automation": {
        try {
          const task = updateAutomationFromInput(rec.task || rec);
          return respond(rec.type, { ok: true, task: publicAutomation(task), automations: publicAutomations() });
        } catch (e: any) {
          return respond(rec.type, { ok: false, error: String(e?.message ?? e) }, false);
        }
      }
      case "delete_automation": {
        const id = String(rec.id || "");
        const before = automationTasks.length;
        automationTasks = automationTasks.filter((t) => t.id !== id);
        if (automationTasks.length === before) return respond(rec.type, { ok: false, error: "Automation task not found" }, false);
        saveAutomations();
        broadcastAutomations();
        return respond(rec.type, { ok: true, automations: publicAutomations() });
      }
      case "run_automation": {
        const task = automationTasks.find((t) => t.id === String(rec.id || ""));
        if (!task) return respond(rec.type, { ok: false, error: "Automation task not found" }, false);
        if (automationRunning.has(task.id)) return respond(rec.type, { ok: false, error: "Automation is already running" }, false);
        const started = runAutomationTask(task, true);
        return respond(rec.type, { ok: started, error: started ? "" : "Could not start automation", automations: publicAutomations() }, started);
      }
      case "get_team_templates":
        return respond(rec.type, {
          ok: true,
          templates: publicTeamTemplates(),
          workspaces: readWorkspaces(),
        });
      case "create_team_template": {
        try {
          const template = createTeamTemplateFromInput(rec.template || rec);
          return respond(rec.type, { ok: true, template, templates: publicTeamTemplates() });
        } catch (e: any) {
          return respond(rec.type, { ok: false, error: String(e?.message ?? e) }, false);
        }
      }
      case "update_team_template": {
        try {
          const template = updateTeamTemplateFromInput(rec.template || rec);
          return respond(rec.type, { ok: true, template, templates: publicTeamTemplates() });
        } catch (e: any) {
          return respond(rec.type, { ok: false, error: String(e?.message ?? e) }, false);
        }
      }
      case "delete_team_template": {
        const id = String(rec.id || "");
        const before = teamTemplates.length;
        teamTemplates = teamTemplates.filter((t) => t.id !== id);
        if (teamTemplates.length === before) return respond(rec.type, { ok: false, error: "Team template not found" }, false);
        saveTeamTemplates();
        broadcastTeamTemplates();
        return respond(rec.type, { ok: true, templates: publicTeamTemplates() });
      }

      default:
        return respond(rec.type, null);
    }
  }

  // ---------- HTTP server ----------
  // ---------- workspaces: phone-UI groups sessions by folder ----------
  const WORKSPACES_FILE = join(homedir(), ".pi", "agent", "pi-remote-workspaces.json");
  function readWorkspaces(): { name: string; path: string }[] {
    try { return JSON.parse(readFileSync(WORKSPACES_FILE, "utf-8")); } catch { return []; }
  }
  function addWorkspace(name: string, path: string) {
    const list = readWorkspaces();
    const i = list.findIndex((w) => w.name === name);
    if (i >= 0) list[i].path = path;
    else list.push({ name, path });
    try { writeFileSync(WORKSPACES_FILE, JSON.stringify(list, null, 2)); } catch { /* disk full */ }
  }

  // Workspace root for /files and /file: the cwd of the session the UI is
  // viewing (SHARED.activeSessionFile, which follows chat switches), not the
  // hub's own session, falling back to the process cwd.
  async function currentCwd(): Promise<string> {
    for (const f of [activeSessionFile(), ctxRef?.sessionManager.getSessionFile()]) {
      if (!f) continue;
      try {
        const first = (await readFileP(f, "utf-8")).split("\n", 1)[0];
        const e = JSON.parse(first);
        if (e?.cwd) return e.cwd as string;
      } catch { /* unreadable header */ }
    }
    return process.cwd();
  }

  let terminalService: any = null;
  let terminalServicePromise: Promise<any> | null = null;
  function getTerminalService(): Promise<any> {
    if (terminalService) return Promise.resolve(terminalService);
    if (!terminalServicePromise) {
      terminalServicePromise = (async () => {
        const file = join(TERMINAL_DIR, "terminal.mjs");
        if (!existsSync(file)) throw new Error("Embedded terminal module missing: " + file);
        const mod: any = await import(pathToFileURL(file).href);
        terminalService = mod.createTerminalService({ webDir: WEB_DIR, getCwd: currentCwd });
        return terminalService;
      })();
    }
    return terminalServicePromise;
  }
  function killAllTerminals(): void {
    if (!terminalService) return;
    try { terminalService.killAll(); } catch { /* best effort */ }
  }

  // The pi console is on-demand: /host-terminal only proxies while the selected
  // chat has been promoted to a TUI. All other chats stay headless.
  const hostTerminalStreams = HOST_TERMINAL_STREAMS;

  function hostTerminalTarget(): { port: number; file: string } | null {
    if (CONSOLE.state !== "open" || !CONSOLE.file) return null;
    const file = CONSOLE.file;
    const parent = parentSessionFile();
    if (parent && samePath(parent, file)) {
      return HOST_TERMINAL_PORT ? { port: HOST_TERMINAL_PORT, file } : null;
    }
    const worker = WORKERS.get(sessionKey(file));
    if (!worker?.ready || worker.mode !== "tui" || !worker.terminalPort) return null;
    return { port: worker.terminalPort, file };
  }

  function postHostTerminalResize(port: number, cols: number, rows: number): void {
    try {
      const body = JSON.stringify({ cols, rows });
      const rq = httpRequest({
        hostname: "127.0.0.1", port, path: "/resize", method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          authorization: "Bearer " + TOKEN,
        },
      }, (rs) => { try { rs.resume(); } catch { /* ignore */ } });
      rq.on("error", () => {});
      rq.end(body);
    } catch { /* target not ready */ }
  }

  function nudgeHostTerminal(port: number): void {
    // host-pty only replays incremental terminal frames. A size change makes
    // pi's TUI repaint the full screen after we attach a switched-in client.
    const cols = Math.max(20, lastHostTerminalSize.cols || 100);
    const rows = Math.max(5, lastHostTerminalSize.rows || 30);
    postHostTerminalResize(port, Math.max(20, cols - 1), rows);
    setTimeout(() => { try { postHostTerminalResize(port, cols, rows); } catch { /* ignore */ } }, 90);
  }

  function closeHostTerminalStreams(): void {
    for (const entry of Array.from(hostTerminalStreams)) {
      try { entry.close?.({ type: "exit", code: 0, message: "pi console closed" }); } catch { try { entry.close?.(); } catch { /* ignore */ } }
    }
    hostTerminalStreams.clear();
  }

  function refreshHostTerminalStreams(): void {
    if (!hostTerminalTarget()) { closeHostTerminalStreams(); return; }
    for (const entry of hostTerminalStreams) {
      try {
        entry.res.write("data: " + JSON.stringify({ type: "data", data: "\u001b[2J\u001b[H\u001b[3J" }) + "\n\n");
      } catch { /* gone */ }
      entry.reconnect?.();
    }
  }

  function startHostTerminalStream(req: any, res: any): void {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write(": connected\n\n");
    const entry: any = { req, res, upstream: null, connecting: false, closed: false, reconnect: null };
    hostTerminalStreams.add(entry);
    let reconnectTimer: any = null;
    const schedule = () => {
      if (entry.closed || entry.connecting || reconnectTimer) return;
      reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, 120);
    };
    const connect = () => {
      if (entry.closed || entry.connecting) return;
      const target = hostTerminalTarget();
      if (!target?.port) { entry.close?.(); return; }
      entry.connecting = true;
      const headers: Record<string, any> = { authorization: "Bearer " + TOKEN };
      const up = httpRequest(
        { hostname: "127.0.0.1", port: target.port, path: "/stream?fresh=1", method: "GET", headers },
        (upRes) => {
          if (entry.closed || entry.upstream !== up) { try { upRes.resume(); } catch { /* ignore */ } return; }
          entry.connecting = false;
          upRes.on("data", (chunk: Buffer) => { try { res.write(chunk); } catch { /* gone */ } });
          const done = () => {
            if (entry.closed || entry.upstream !== up) return;
            entry.upstream = null;
            entry.connecting = false;
            schedule();
          };
          upRes.on("end", done);
          upRes.on("error", done);
          nudgeHostTerminal(target.port);
        },
      );
      entry.upstream = up;
      up.on("error", () => {
        if (entry.upstream !== up) return;
        entry.upstream = null;
        entry.connecting = false;
        schedule();
      });
      up.end();
    };
    const cleanup = () => {
      if (entry.closed) return;
      entry.closed = true;
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      hostTerminalStreams.delete(entry);
      const old = entry.upstream;
      entry.upstream = null;
      try { old?.destroy(); } catch { /* ignore */ }
    };
    entry.close = (frame?: any) => {
      if (entry.closed) return;
      if (frame) {
        try { res.write("data: " + JSON.stringify(frame) + "\n\n"); } catch { /* gone */ }
      }
      cleanup();
      try { res.end(); } catch { /* gone */ }
    };
    entry.reconnect = () => {
      if (entry.closed) return;
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      const old = entry.upstream;
      entry.upstream = null;
      entry.connecting = false;
      try { old?.destroy(); } catch { /* ignore */ }
      connect();
    };
    req.on("close", cleanup);
    res.on("close", cleanup);
    connect();
  }

  function proxyHostTerminal(req: any, res: any, url: URL): Promise<void> {
    return new Promise((resolve) => {
      const sub = "/" + url.pathname.slice("/host-terminal/".length);
      if (sub === "/stream" && req.method === "GET") {
        if (!hostTerminalTarget()) {
          res.writeHead(404, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
          res.end(JSON.stringify({ ok: false, error: "pi console is not open" }));
          resolve();
          return;
        }
        startHostTerminalStream(req, res);
        resolve();
        return;
      }
      const target = hostTerminalTarget();
      if (!target?.port) {
        if (!res.headersSent) {
          res.writeHead(404, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
          res.end(JSON.stringify({ ok: false, error: "pi console is not open" }));
        }
        resolve();
        return;
      }
      if (sub === "/resize" && req.method === "POST") {
        let raw = "";
        req.on("data", (chunk: Buffer) => { raw = (raw + chunk.toString("utf8")).slice(-4096); });
        req.on("end", () => {
          try {
            const size = JSON.parse(raw || "{}");
            if (Number.isFinite(size.cols) && Number.isFinite(size.rows)) {
              lastHostTerminalSize = SHARED.hostTerminalSize = {
                cols: Math.max(20, Math.min(500, Math.round(size.cols))),
                rows: Math.max(5, Math.min(200, Math.round(size.rows))),
              };
            }
          } catch { /* keep previous size */ }
        });
      }
      const upstreamPath = "/" + url.pathname.slice("/host-terminal/".length) + url.search;
      const headers: Record<string, any> = { ...req.headers, authorization: "Bearer " + TOKEN };
      delete headers.cookie;
      const upstream = httpRequest(
        { hostname: "127.0.0.1", port: target.port, path: upstreamPath, method: req.method, headers },
        (upRes) => {
          if (!res.headersSent) res.writeHead(upRes.statusCode || 502, upRes.headers);
          upRes.pipe(res);
          upRes.on("end", () => resolve());
          upRes.on("error", () => resolve());
        },
      );
      upstream.on("error", () => {
        if (!res.headersSent) {
          res.writeHead(503, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
          res.end(JSON.stringify({ ok: false, error: "host terminal unavailable" }));
        }
        resolve();
      });
      req.on("aborted", () => { try { upstream.destroy(); } catch { /* ignore */ } });
      res.on("close", () => { try { upstream.destroy(); } catch { /* ignore */ } resolve(); });
      req.pipe(upstream);
    });
  }

  // ---------- pi-crew run state (the teamwork panel) ----------
  // pi-crew keeps runs under a project root (project .crew or .pi/teams) and
  // under its user root, %USERPROFILE%/.pi/agent/extensions/pi-crew. Current
  // pi-crew versions write Agent / background runs to the user root, so scan
  // both. Each run has manifest.json (run meta), tasks.json and agents.json.
  // We only read them and ship a compact snapshot to the browser - pi-crew
  // owns every write.
  function crewRoots(cwd: string): string[] {
    const roots: string[] = [];
    const seen = new Set<string>();
    const add = (dir: string): void => {
      if (!dir) return;
      const full = resolve(dir);
      const key = process.platform === "win32" ? full.toLowerCase() : full;
      if (seen.has(key)) return;
      seen.add(key);
      roots.push(full);
    };
    const home = resolve(homedir());
    const temp = resolve(tmpdir());
    const markers = [
      ".git", ".pi", ".crew", ".hg", ".svn", ".factory", ".omc",
      "package.json", "pyproject.toml", "Cargo.toml", "go.mod", "pom.xml",
      "composer.json", "build.gradle", "build.gradle.kts",
    ];
    let projectRoot = resolve(cwd);
    let cur = projectRoot;
    while (cur !== home && cur !== temp) {
      if (markers.some((m) => existsSync(join(cur, m)))) { projectRoot = cur; break; }
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
    for (const base of new Set([resolve(cwd), projectRoot])) {
      add(join(base, ".pi", "teams"));
      add(join(base, ".crew"));
    }
    // pi-crew's userCrewRoot(): default ~/.pi/agent/extensions/pi-crew, plus
    // PI_CREW_HOME / legacy PI_TEAMS_HOME overrides.
    add(join(AGENT_DIR, "extensions", "pi-crew"));
    for (const h of [process.env.PI_CREW_HOME, process.env.PI_TEAMS_HOME, homedir()]) {
      if (h) add(join(h, ".pi", "agent", "extensions", "pi-crew"));
    }
    return roots;
  }
  function crewRunRoots(cwd: string): string[] {
    return crewRoots(cwd).map((root) => join(root, "state", "runs"));
  }

  async function readCrewRuns(cwd: string): Promise<any[]> {
    const dirs: string[] = [];
    for (const root of crewRunRoots(cwd)) {
      try {
        const ents = await readdirP(root, { withFileTypes: true });
        for (const d of ents) if (d.isDirectory()) dirs.push(join(root, d.name));
      } catch { /* no runs there yet */ }
    }
    const readJson = async (file: string): Promise<any> => {
      try { return JSON.parse(await readFileP(file, "utf-8")); } catch { return null; }
    };
    const runs: any[] = [];
    for (const dir of dirs) {
      const name = dir.split(/[\\/]/).pop() || dir;
      const manifest = await readJson(join(dir, "manifest.json"));
      if (!manifest) continue;
      const rawTasks = await readJson(join(dir, "tasks.json"));
      const rawAgents = await readJson(join(dir, "agents.json"));
      const tasks: any[] = Array.isArray(rawTasks) ? rawTasks : (rawTasks?.tasks ?? []);
      const agents: any[] = Array.isArray(rawAgents) ? rawAgents : (rawAgents?.agents ?? []);
      // summary.md next to the artifacts is the human-readable run report
      let summary = "";
      if (manifest.artifactsRoot) {
        try { summary = (await readFileP(join(manifest.artifactsRoot, "summary.md"), "utf-8")).slice(0, 4000); }
        catch { /* no summary yet */ }
      }
      runs.push({
        runId: manifest.runId || name,
        team: manifest.team || "",
        workflow: manifest.workflow || "",
        goal: manifest.goal || "",
        status: manifest.status || "unknown",
        createdAt: manifest.createdAt || "",
        updatedAt: manifest.updatedAt || "",
        summary,
        tasks: tasks.map((t: any) => ({
          id: t.id,
          stepId: t.stepId,
          title: t.title,
          role: t.role,
          agent: t.agent,
          status: t.status,
          dependsOn: Array.isArray(t.dependsOn) ? t.dependsOn : [],
          attempts: Array.isArray(t.attempts) ? t.attempts.length : 0,
          startedAt: t.startedAt || t.attempts?.[0]?.startedAt,
          endedAt: t.finishedAt || t.attempts?.[t.attempts.length - 1]?.endedAt,
          error: t.error || t.attempts?.[t.attempts.length - 1]?.error || "",
        })),
        agents: agents.map((a: any) => {
          const pr = a.progress && typeof a.progress === "object" ? a.progress : {};
          return {
            taskId: a.taskId,
            agent: a.agent,
            role: a.role,
            status: a.status,
            startedAt: a.startedAt,
            completedAt: a.completedAt,
            model: a.routing?.resolved || a.model || "",
            toolUses: a.toolUses || 0,
            error: a.error ? String(a.error).slice(0, 400) : "",
            progress: {
              toolCount: pr.toolCount ?? a.toolUses ?? 0,
              activityState: pr.activityState || "",
              lastActivityAt: pr.lastActivityAt || "",
              durationMs: pr.durationMs ?? null,
              tokens: pr.tokens ?? null,
              recentTools: Array.isArray(pr.recentTools) ? pr.recentTools.slice(-6).map((r: any) => ({
                tool: String(r?.tool || r?.name || "tool"),
                args: String(r?.args || "").slice(0, 300),
                endedAt: r?.endedAt || null,
              })) : [],
              recentOutput: Array.isArray(pr.recentOutput) ? pr.recentOutput.slice(-4).map((line: any) => String(line).slice(0, 500)) : [],
            },
          };
        }),
      });
    }
    runs.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const seen = new Set<string>();
    return runs.filter((r) => (seen.has(r.runId) ? false : (seen.add(r.runId), true))).slice(0, 12);
  }

  // Delete finished crew runs the way the panel lists them. `onlyRunId` limits
  // it to one run (the per-row clear); empty clears every finished run.
  const CREW_ACTIVE = new Set(["queued", "planning", "running"]);

  /** Read one pi-crew run for the read-only Watch live dialog. */
  async function readCrewLive(cwd: string, runId: string): Promise<any> {
    if (!/^[A-Za-z0-9._-]{1,160}$/.test(runId)) throw new Error("Invalid run id");
    const runs = await readCrewRuns(cwd);
    const run = runs.find((r) => String(r.runId) === runId);
    if (!run) throw new Error("Team run not found");
    let runDir = "";
    for (const root of crewRunRoots(cwd)) {
      const dir = join(root, runId);
      if (existsSync(join(dir, "manifest.json"))) { runDir = dir; break; }
    }
    const events: any[] = [];
    if (runDir) {
      let raw = "";
      try { raw = await readFileP(join(runDir, "events.jsonl"), "utf-8"); } catch { /* early or cleaned run */ }
      for (const line of raw.split("\n").slice(-500)) {
        if (!line.trim()) continue;
        let e: any;
        try { e = JSON.parse(line); } catch { continue; }
        const data = e.data && typeof e.data === "object" ? e.data : {};
        let message = e.message || "";
        if (!message) {
          if (e.type === "task.started") message = "Task " + (data.agent || data.role || e.taskId || "") + " started";
          else if (e.type === "task.progress") {
            const bits: string[] = [];
            if (data.currentTool) bits.push("tool " + data.currentTool);
            if (data.toolCount != null) bits.push(data.toolCount + " tools");
            if (data.tokens != null) bits.push(data.tokens + " tokens");
            message = bits.join(" \u00b7 ") || String(data.eventType || "");
          } else if (e.type === "task.completed") message = "Task completed";
          else if (e.type === "task.failed") message = "Task failed" + (data.error ? ": " + String(data.error).slice(0, 200) : "");
          else if (e.type === "worker.spawned") message = "Worker spawned";
          else if (e.type === "run.running") message = data.team ? "Running " + data.team : "Running team workflow";
          else message = String(e.type || "event");
        }
        events.push({
          at: e.time || e.timestamp || null,
          type: String(e.type || "event"),
          taskId: String(e.taskId || ""),
          message: String(message).replace(/\s+/g, " ").trim().slice(0, 400),
        });
      }
    }
    const activityTimes = (run.agents || [])
      .map((a: any) => a.progress?.lastActivityAt)
      .filter(Boolean)
      .sort();
    const lastActivityAt = activityTimes[activityTimes.length - 1]
      || (events.length ? events[events.length - 1].at : null);
    const active = CREW_ACTIVE.has(String(run.status || ""));
    const created = Date.parse(String(run.createdAt || ""));
    const updated = Date.parse(String(run.updatedAt || ""));
    const end = active || !Number.isFinite(updated) ? Date.now() : updated;
    return {
      ok: true,
      ...run,
      active,
      elapsedMs: Number.isFinite(created) ? Math.max(0, end - created) : null,
      lastActivityAt,
      events: events.slice(-80),
      serverNow: Date.now(),
    };
  }

  async function clearCrewRuns(cwd: string, onlyRunId = ""): Promise<{ ok: boolean; removed: string[]; skipped: string[] }> {
    const removed: string[] = [];
    const skipped: string[] = [];
    for (const crewRoot of crewRoots(cwd)) {
      const root = join(crewRoot, "state", "runs");
      let ents: any[];
      try { ents = await readdirP(root, { withFileTypes: true }); } catch { continue; }
      for (const d of ents) {
        if (!d.isDirectory()) continue;
        const dir = join(root, d.name);
        let manifest: any = null;
        try { manifest = JSON.parse(await readFileP(join(dir, "manifest.json"), "utf-8")); } catch { /* broken run dir */ }
        const runId = String(manifest?.runId || d.name);
        if (onlyRunId && runId !== onlyRunId) continue;
        if (manifest && CREW_ACTIVE.has(String(manifest.status))) {
          skipped.push(runId);
          continue;
        }
        try {
          await rmP(dir, { recursive: true, force: true });
          // Artifacts sit beside the state folder (…/pi-crew/artifacts/<runId>).
          // Only remove a path proven to be inside this crew root's artifacts
          // directory; the manifest is pi-crew data, not a trusted path input.
          const art = manifest?.artifactsRoot ? String(manifest.artifactsRoot) : "";
          const artRel = art ? relative(resolve(crewRoot), resolve(art)) : "";
          const artOk = !!artRel && !artRel.startsWith("..") && !isAbsolute(artRel)
            && (artRel === "artifacts" || artRel.startsWith("artifacts" + sep));
          if (artOk) await rmP(art, { recursive: true, force: true }).catch(() => {});
          removed.push(runId);
        } catch {
          skipped.push(runId);
        }
      }
    }
    return { ok: true, removed, skipped };
  }

  // Markdown transcript of a session ("Copy Session as Markdown").
  function sessionMarkdown(file: string, raw: string): string {
    const blocks: string[] = [];
    let title = "";
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      let e: any;
      try { e = JSON.parse(line); } catch { continue; }
      if (e.type !== "message" || !e.message) continue;
      const m = e.message;
      const parts: any[] = typeof m.content === "string" ? [{ type: "text", text: m.content }] : (m.content || []);
      const texts: string[] = [];
      const extras: string[] = [];
      for (const p of parts) {
        if (p.type === "text" && p.text) texts.push(String(p.text));
        else if (p.type === "toolCall") {
          const arg = JSON.stringify(p.arguments || {});
          extras.push("- tool `" + (p.name || "tool") + "` " + (arg.length > 200 ? arg.slice(0, 200) + "\u2026" : arg));
        } else if (p.type === "image") extras.push("- [image]");
      }
      const text = texts.join("\n").trim();
      if (m.role === "user" && text && !title) title = text.replace(/\s+/g, " ").slice(0, 80);
      const body = [text, extras.join("\n")].filter(Boolean).join("\n\n");
      if (!body) continue;
      if (m.role === "user") blocks.push("## User\n\n" + body);
      else if (m.role === "assistant") blocks.push("## Assistant\n\n" + body);
      else if (m.role === "toolResult") blocks.push("### Tool result\n\n" + body);
    }
    const name = file.split(/[\\/]/).pop()?.replace(/\.jsonl$/, "") || "session";
    return "# " + (title || name) + "\n\n" + blocks.join("\n\n") + "\n";
  }

  // ---------- skills (Active skills panel) ----------
  async function collectSkills(): Promise<{ skills: any[]; cwd: string; roots: string[] }> {
    const cwd = await currentCwd();
    const home = homedir();
    const agentDir = process.env.PI_CODING_AGENT_DIR || join(home, ".pi", "agent");
    const roots = [
      { source: "custom", dir: join(agentDir, "skills") },
      { source: "user-agents", dir: join(home, ".agents", "skills") },
      { source: "project-agents", dir: join(cwd, ".agents", "skills") },
      { source: "project", dir: join(cwd, ".pi", "skills") },
    ];
    const skills: any[] = [];
    const seen = new Set<string>();
    for (const root of roots) {
      let entries: any[] = [];
      try { entries = await readdirP(root.dir, { withFileTypes: true }); } catch { continue; }
      for (const e of entries) {
        if (!e.isDirectory()) continue;
        const file = join(root.dir, e.name, "SKILL.md");
        let raw = "";
        try { raw = await readFileP(file, "utf-8"); } catch { continue; }
        const key = e.name;
        if (seen.has(key)) continue;
        seen.add(key);
        let name = e.name, description = "", body = raw;
        const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
        if (fm) {
          body = raw.slice(fm[0].length);
          for (const line of fm[1].split(/\r?\n/)) {
            const m = /^(name|description)\s*:\s*(.*)$/.exec(line);
            if (!m) continue;
            const v = m[2].trim().replace(/^["']|["']$/g, "");
            if (m[1] === "name" && v) name = v;
            if (m[1] === "description") description = v;
          }
        }
        skills.push({ name, description, source: root.source, path: file, body });
      }
    }
    skills.sort((a, b) => a.name.localeCompare(b.name));
    return { skills, cwd, roots: roots.map((r) => r.dir) };
  }

  async function collectMemory(): Promise<{ files: any[]; cwd: string; at: number; searched: string[] }> {
    const cwd = await currentCwd();
    const home = homedir();
    const agentDir = process.env.PI_CODING_AGENT_DIR || join(home, ".pi", "agent");
    const names = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD", "MEMORY.md", "memory.md"];
    const files: any[] = [];
    const seen = new Set<string>();
    const take = async (dir: string, scope: string) => {
      for (const nm of names) {
        const p = join(dir, nm);
        if (seen.has(p.toLowerCase())) continue;
        try {
          const st = await statP(p);
          if (!st.isFile()) continue;
        } catch { continue; }
        let content = "";
        try { content = await readFileP(p, "utf-8"); } catch { continue; }
        seen.add(p.toLowerCase());
        files.push({ name: nm, path: p, scope, content, size: content.length, mtime: Date.now() });
        break; // one memory file per directory, like pi's context loader
      }
    };
    await take(agentDir, "global");
    // walk from the root down to cwd so the ordering reads global -> project
    const chain: string[] = [];
    let cur = cwd;
    while (true) {
      chain.unshift(cur);
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
    for (const dir of chain) await take(dir, "project");
    return { files, cwd, at: Date.now(), searched: [agentDir, ...chain] };
  }

  // ---------- Session Memory (hybrid token trimming) ----------
  // session-memory.ts owns the archive/card files. The bridge only exposes the
  // current workspace/session state and the visible on/off switch.
  const SESSION_MEMORY_DIR = process.env.APPELLO_SESSION_MEMORY_DIR || join(AGENT_DIR, "session-memory");
  function memorySessionKey(fileOrId: string | null | undefined): string {
    const raw = String(fileOrId || "session");
    const base = basename(raw).replace(/\.jsonl$/i, "").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 120) || "session";
    const hash = createHash("sha256").update(raw).digest("hex").slice(0, 8);
    return `${base}-${hash}`;
  }
  function memoryPaths(ctx: any) {
    const cwd = String(ctx?.sessionManager?.getCwd?.() || process.cwd());
    const abs = resolve(cwd);
    const norm = process.platform === "win32" ? abs.toLowerCase() : abs;
    const hash = createHash("sha256").update(norm).digest("hex").slice(0, 16);
    const sessionFile = ctx?.sessionManager?.getSessionFile?.() || null;
    const sessionId = ctx?.sessionManager?.getSessionId?.() || null;
    const key = memorySessionKey(sessionFile || sessionId || "session");
    const workspaceDir = join(SESSION_MEMORY_DIR, "workspaces", hash);
    return {
      cwd,
      sessionFile,
      sessionId,
      key,
      workspaceDir,
      disabled: join(workspaceDir, "disabled"),
      autocarry: join(workspaceDir, "autocarry"),
      latest: join(workspaceDir, "latest.json"),
      sessionJson: join(workspaceDir, "sessions", `${key}.json`),
      sessionMd: join(workspaceDir, "sessions", `${key}.md`),
    };
  }
  function readSessionMemoryInfo(ctx: any) {
    const p = memoryPaths(ctx);
    const available = existsSync(SESSION_MEMORY_DIR);
    const enabled = !existsSync(p.disabled);
    const carryEnv = ["1", "true", "yes", "on"].includes(
      String(process.env.APPELLO_SESSION_MEMORY_AUTOCARRY || "").trim().toLowerCase(),
    );
    let autoCarry = carryEnv;
    try {
      if (existsSync(p.autocarry)) {
        const raw = readFileSync(p.autocarry, "utf8").trim().toLowerCase();
        if (["1", "true", "yes", "on"].includes(raw)) autoCarry = true;
        else if (["0", "false", "no", "off"].includes(raw)) autoCarry = false;
      }
    } catch { /* use env default */ }
    let state: any = null;
    try { state = JSON.parse(readFileSync(p.sessionJson, "utf8")); } catch { /* no memory yet */ }
    const has = !!state && typeof state === "object";
    const cardActive = has ? !!state.cardActive : false;
    return {
      available,
      enabled,
      autoCarry,
      active: enabled && has && (cardActive || Number(state.archivedMessages || 0) > 0 || !!state.loadedFromPrevious),
      sessionFile: p.sessionFile,
      memoryPath: has ? (state.memoryPath || p.sessionMd) : p.sessionMd,
      cardTokens: has ? Number(state.cardTokens || 0) : 0,
      cardActive,
      archivedMessages: has ? Number(state.archivedMessages || 0) : 0,
      messageCount: has ? Number(state.messageCount || 0) : 0,
      loadedFromPrevious: has ? !!state.loadedFromPrevious : false,
      sourceSessionFile: has ? (state.sourceSessionFile || null) : null,
      sourceSessionId: has ? (state.sourceSessionId || null) : null,
      updatedAt: has ? (state.updatedAt || null) : null,
      hasModelSummary: has ? !!state.modelSummary : false,
      archiveFiles: has && Array.isArray(state.archiveFiles) ? state.archiveFiles : [],
    };
  }
  function setSessionMemoryEnabled(ctx: any, enabled: boolean) {
    const p = memoryPaths(ctx);
    mkdirSync(p.workspaceDir, { recursive: true });
    if (enabled) {
      try { unlinkSync(p.disabled); } catch { /* already on */ }
    } else {
      writeFileSync(p.disabled, "off\n", "utf8");
    }
    return readSessionMemoryInfo(ctx);
  }
  function setSessionMemoryAutocarry(ctx: any, enabled: boolean) {
    const p = memoryPaths(ctx);
    mkdirSync(p.workspaceDir, { recursive: true });
    writeFileSync(p.autocarry, enabled ? "on\n" : "off\n", "utf8");
    if (enabled) {
      // Make the current chat immediately available as the "previous chat"
      // for the next new chat, even before its next memory sync.
      try {
        if (existsSync(p.sessionJson)) {
          const state = JSON.parse(readFileSync(p.sessionJson, "utf8"));
          if (state && typeof state === "object") {
            writeFileSync(p.latest, JSON.stringify({
              sessionFile: p.sessionFile,
              sessionId: p.sessionId,
              sessionKey: p.key,
              memoryPath: state.memoryPath || p.sessionMd,
              updatedAt: state.updatedAt || Date.now(),
            }, null, 2) + "\n", "utf8");
          }
        }
      } catch { /* next sync will publish it */ }
    } else {
      try { unlinkSync(p.latest); } catch { /* no latest pointer */ }
    }
    return readSessionMemoryInfo(ctx);
  }

  const server = createServer(async (req, res) => {
    try {
      await handleRequest(req, res);
    } catch (err: any) {
      // A throw inside a route used to escape as an unhandled rejection and end
      // the whole pi process (uncaughtException) - one bad request killed the
      // session. Answer 500 instead and keep serving.
      console.error(`pi-remote: ${req.method} ${req.url} failed:`, err);
      try {
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
          res.end("pi-remote: request failed");
        } else if (!res.writableEnded) {
          res.end();
        }
      } catch { /* client already gone */ }
    }
  });

  async function handleRequest(req: any, res: any): Promise<void> {
    const url = new URL(req.url || "/", `http://localhost:${PORT}`);

    // Unlock: a valid ?token= on the UI route plants the cookie, so the phone
    // handles the token once and every later request (SSE, POSTs, /export) is
    // authorised without touching the page's own fetch calls.
    if ((url.pathname === "/" || url.pathname === "/index.html") && tokenMatches(url.searchParams.get("token"))) {
      res.setHeader("Set-Cookie", `pi_remote=${TOKEN}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
    }
    if (!tokenMatches(requestToken(req, url))) {
      res.writeHead(401, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(LOCK_PAGE);
      return;
    }

    if (url.pathname === "/" || url.pathname === "/index.html") {
      readFile(join(WEB_DIR, "index.html"), (err, html) => {
        if (err) {
          res.writeHead(500, { "Content-Type": "text/plain" });
          res.end(String(err));
        } else {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
          res.end(html);
        }
      });
      return;
    }

    if (url.pathname.startsWith("/vendor/") || url.pathname.startsWith("/terminal/")) {
      const terminals = await getTerminalService();
      await terminals.handle(req, res, url);
      return;
    }

    if (url.pathname.startsWith("/host-terminal/")) {
      await proxyHostTerminal(req, res, url);
      return;
    }

    if (url.pathname === "/upload-file" && req.method === "POST") {
      // Files dropped/attached in the phone composer: store them under a temp
      // folder so the agent can read them by path.
      const rawName = (url.searchParams.get("name") || "file").replace(/[\\/:*?"<>|]/g, "_").slice(0, 120) || "file";
      const chunks: Buffer[] = [];
      let tooBig = false;
      for await (const chunk of req) {
        chunks.push(chunk as Buffer);
        if (chunks.reduce((n, c) => n + c.length, 0) > 200 * 1024 * 1024) { tooBig = true; break; }
      }
      if (tooBig) { res.writeHead(413, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "file too large (200 MB max)" })); return; }
      try {
        const dir = join(tmpdir(), "pi-remote-files");
        mkdirSync(dir, { recursive: true });
        const target = join(dir, Date.now() + "-" + rawName);
        writeFileSync(target, Buffer.concat(chunks));
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: true, name: rawName, path: target, size: Buffer.concat(chunks).length }));
      } catch (e: any) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: String(e?.message ?? e) }));
      }
      return;
    }

    if (url.pathname === "/export") {
      const file = ctxRef ? ctxRef.sessionManager.getSessionFile() : undefined;
      if (!file) { res.writeHead(404, { "Content-Type": "text/plain" }); res.end("no session file"); return; }
      if (url.searchParams.get("format") === "md") {
        // "Copy Session as Markdown": plain markdown transcript of the session.
        readFile(file, "utf-8", (err, data) => {
          if (err) { res.writeHead(500, { "Content-Type": "text/plain" }); res.end(String(err)); return; }
          res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" });
          res.end(sessionMarkdown(file, data));
        });
        return;
      }
      readFile(file, (err, data) => {
        if (err) { res.writeHead(500, { "Content-Type": "text/plain" }); res.end(String(err)); return; }
        const name = file.split(/[\\/]/).pop() || "session.jsonl";
        res.writeHead(200, {
          "Content-Type": "application/x-ndjson",
          "Content-Disposition": `attachment; filename="${name}"`,
          "Cache-Control": "no-store",
        });
        res.end(data);
      });
      return;
    }

    if (url.pathname === "/debug") {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({
        ctxBound: !!ctxRef,
        sessionFile: ctxRef?.sessionManager?.getSessionFile?.() || null,
        sessionId: ctxRef?.sessionManager?.getSessionId?.() || null,
        model: ctxRef?.model ? {
          id: String((ctxRef.model as any).id || ""),
          provider: String((ctxRef.model as any).provider || ""),
        } : null,
        activeSessionFile: activeSessionFile(),
        isStreaming: !!ctxRef && typeof ctxRef.isIdle === "function" ? !ctxRef.isIdle() : false,
        runningJobs: [...jobs.values()].filter((j) => j.status === "running").length,
        workers: [...WORKERS.values()].map((w: any) => ({
        file: w.file || null, cwd: w.cwd || null, mode: w.mode || "headless", port: w.port, terminalPort: w.terminalPort || 0, ready: !!w.ready, alive: w.exitCode == null,
        })),
        sseClients: clients.size,
        startedAt,
      }));
      return;
    }

    if (url.pathname === "/console/status" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({
        ok: true,
        available: consoleAvailableFor(activeSessionFile()),
        state: CONSOLE.state,
        open: CONSOLE.state === "open",
        waiting: CONSOLE.state === "waiting" || CONSOLE.state === "opening",
        sessionFile: CONSOLE.file,
        activeSessionFile: activeSessionFile(),
        reason: CONSOLE.reason || "",
        message: CONSOLE.message || "",
      }));
      return;
    }

    if (url.pathname === "/jobs" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ ok: true, jobs: [...jobs.values()].map(publicJob) }));
      return;
    }

    if (url.pathname === "/jobs/import" && req.method === "POST") {
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 12 * 1024 * 1024) { raw = ""; break; }
      }
      let data: any = {};
      try { data = JSON.parse(raw || "{}"); } catch { data = {}; }
      let imported = 0;
      if (Array.isArray(data.jobs)) {
        for (const rawJob of data.jobs.slice(0, 100)) {
          if (!rawJob || typeof rawJob !== "object" || !rawJob.id || rawJob.status === "running") continue;
          const id = String(rawJob.id);
          if (jobs.has(id)) continue;
          jobs.set(id, {
            id,
            command: String(rawJob.command || ""),
            cwd: String(rawJob.cwd || ""),
            sessionFile: rawJob.sessionFile == null ? null : String(rawJob.sessionFile),
            shell: String(rawJob.shell || "cmd"),
            startedAt: Number(rawJob.startedAt) || Date.now(),
            endedAt: Number(rawJob.endedAt) || undefined,
            status: rawJob.status === "error" || rawJob.status === "killed" ? rawJob.status : "exited",
            code: rawJob.code === undefined || rawJob.code === null ? null : Number(rawJob.code),
            output: String(rawJob.output || "").slice(-JOB_MAX_OUTPUT),
            truncated: !!rawJob.truncated,
            launcher: rawJob.launcher ? String(rawJob.launcher) : undefined,
          });
          imported++;
        }
      }
      pruneJobs();
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ ok: true, imported }));
      return;
    }

    if (url.pathname === "/automation/live") {
      const id = url.searchParams.get("id") || "";
      const task = automationTasks.find((t) => t.id === id);
      if (!task) {
        res.writeHead(404, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: false, error: "Automation task not found" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(automationLiveSnapshot(task)));
      return;
    }

    if (url.pathname === "/crew/live") {
      const runId = String(url.searchParams.get("runId") || "");
      if (!/^[A-Za-z0-9._-]{1,160}$/.test(runId)) {
        res.writeHead(400, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: false, error: "Invalid run id" }));
        return;
      }
      try {
        const snapshot = await readCrewLive(activeCrewCwd(), runId);
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(snapshot));
      } catch (e: any) {
        const notFound = /not found/i.test(String(e?.message ?? e));
        res.writeHead(notFound ? 404 : 500, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: false, error: String(e?.message ?? e) }));
      }
      return;
    }

    if (url.pathname === "/version") {
      let v = String(startedAt);
      try { v += "-" + statSync(join(WEB_DIR, "index.html")).mtimeMs; } catch { /* ignore */ }
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ version: v, features: ["terminal", "host-terminal", "native-browser", "crew-live", "remote-control"] }));
      return;
    }

    if (url.pathname === "/sessions") {
      // Every project session dir, not just the current one — the phone drawer
      // groups all sessions by workspace folder.
      const base = join(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"), "sessions");
      const current = activeSessionFile() || (ctxRef ? ctxRef.sessionManager.getSessionFile() : undefined);
      const out: { sessions: any[]; workspaces: { name: string; path: string }[] } = { sessions: [], workspaces: readWorkspaces() };
      for (const dir of await readdirP(base).catch(() => [])) {
        for (const f of (await readdirP(join(base, dir)).catch(() => [])).filter((f) => f.endsWith(".jsonl"))) {
          const file = join(base, dir, f);
          const st = statSync(file);
          let cwd = "", firstUser = "", anyUser = "", count = 0, name = "";
          try {
            for (const line of (await readFileP(file, "utf-8")).split("\n")) {
              if (!line.trim()) continue;
              let e: any; try { e = JSON.parse(line); } catch { continue; }
              if (e.type === "session" && !cwd) cwd = e.cwd || "";
              if (e.type === "session_info") {
                // user-defined display name, latest entry wins
                if (typeof e.name === "string") name = e.name;
                continue;
              }
              if (e.type !== "message") continue;
              count++;
              const m = e.message;
              if (m && m.role === "user") {
                const rawTxt = (typeof m.content === "string" ? m.content
                  : (m.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join(" ")).trim();
                let txt = rawTxt.replace(/\s+/g, " ").trim();
                // The web UI prefixes team-mode prompts with a policy nudge for
                // the model. Keep it out of the sidebar title.
                if (rawTxt.startsWith("Agent teamwork is on")) {
                  const split = rawTxt.indexOf("\n\n");
                  if (split >= 0) txt = rawTxt.slice(split + 2).replace(/\s+/g, " ").trim();
                }
                if (txt && !anyUser) anyUser = txt;
                // compaction rewrites the first user message into a summary;
                // prefer the real opening line as the session title
                if (txt && !firstUser && !txt.startsWith("Compacted")) firstUser = txt;
              }
            }
          } catch { /* unreadable */ }
          out.sessions.push({
            file, cwd, mtime: st.mtimeMs, size: st.size, count,
            firstUser: (firstUser || anyUser).slice(0, 90),
            name: name.slice(0, 90),
            current: samePath(current, file),
            busy: SHARED.busySessions?.has(sessionKey(file)) || false,
          });
        }
      }
      out.sessions.sort((a, b) => b.mtime - a.mtime);
      // getSessionFile() can come back empty mid-session; fall back to the
      // newest session whose cwd is this process's project directory.
      if (!current && !out.sessions.some((s) => s.current)) {
        const live = out.sessions.find((s) => samePath(s.cwd, process.cwd()));
        if (live) live.current = true;
      }
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(out));
      return;
    }

    if (url.pathname === "/web") {
      // In-app browser pane: fetch the page server-side and rewrite its asset
      // URLs through this proxy, so localhost dev servers on the PC are visible
      // from the phone and framing restrictions don't apply.
      const target = url.searchParams.get("url") || "";
      let u: URL;
      try { u = new URL(target); } catch { res.writeHead(400, { "Content-Type": "text/plain" }); res.end("bad url"); return; }
      if (u.protocol !== "http:" && u.protocol !== "https:") { res.writeHead(400, { "Content-Type": "text/plain" }); res.end("only http/https"); return; }
      const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const prox = (abs: string) => "/web?url=" + encodeURIComponent(abs);
      const resolveUrl = (raw: string, base: URL): string | null => {
        const v = raw.trim();
        if (!v || v.startsWith("#") || /^(data:|javascript:|mailto:|tel:|blob:|about:)/i.test(v)) return null;
        try { return new URL(v, base).href; } catch { return null; }
      };
      const rewriteCss = (css: string, base: URL) =>
        css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, raw) => {
          const abs = resolveUrl(raw, base);
          return abs ? "url(" + q + prox(abs) + q + ")" : m;
        });
      const rewriteHtml = (html: string, base: URL) => {
        // drop CSP meta tags that would block our inlined shim, then rewrite URLs
        html = html.replace(/<meta[^>]+http-equiv=["']?content-security-policy["']?[^>]*>/gi, "");
        html = html.replace(/\s(src|href|action|poster|data-src)=(["'])([^"']+)\2/gi, (m, attr, q, raw) => {
          const abs = resolveUrl(raw, base);
          return abs ? ` ${attr}=${q}${prox(abs)}${q}` : m;
        });
        html = html.replace(/\s(srcset)=(["'])([^"']+)\2/gi, (m, attr, q, raw) => {
          const parts = raw.split(",").map((s) => {
            const bits = s.trim().split(/\s+/);
            const abs = resolveUrl(bits[0] || "", base);
            if (!abs) return s;
            bits[0] = prox(abs);
            return bits.join(" ");
          });
          return ` ${attr}=${q}${parts.join(", ")}${q}`;
        });
        html = html.replace(/<style([^>]*)>([\s\S]*?)<\/style>/gi, (m, attrs, css) => `<style${attrs}>${rewriteCss(css, base)}</style>`);
        // route fetch/XHR for absolute http(s) URLs through the proxy too
        const shim = `<script>(function(){var B=${JSON.stringify(base.href)};` +
          `function P(x){try{var a=new URL(x,B);if(!/^https?:$/.test(a.protocol))return x;` +
          `if(a.origin===location.origin)return x;return "/web?url="+encodeURIComponent(a.href);}catch(e){return x;}}` +
          `var f=window.fetch;if(f){window.fetch=function(i,o){try{var u=typeof i==="string"?i:(i&&i.url)||"";var p=P(u);` +
          `if(p!==u){i=typeof i==="string"?p:new Request(p,i);}}catch(e){}return f.call(this,i,o);};}` +
          `var xo=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){var a=[].slice.call(arguments);` +
          `a[1]=P(String(u));return xo.apply(this,a);};` +
          `document.addEventListener("click",function(e){var a=e.target&&e.target.closest&&e.target.closest("a[href]");` +
          `if(!a)return;var h=a.getAttribute("href")||"";if(/^#/.test(h))return;var abs=null;try{abs=new URL(h,B).href}catch(_){return;}` +
          `e.preventDefault();parent.postMessage({piBrowserNav:abs},"*");},true);` +
          `})();</script>`;
        if (/<head[^>]*>/i.test(html)) html = html.replace(/<head([^>]*)>/i, (m) => m + shim);
        else html = shim + html;
        return html;
      };
      try {
        const r = await fetch(u.href, {
          redirect: "follow",
          signal: AbortSignal.timeout(20000),
          headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) pi-remote", accept: String(req.headers.accept || "*/*") },
        });
        const finalBase = new URL(r.url || u.href);
        const ct = String(r.headers.get("content-type") || "application/octet-stream");
        const buf = Buffer.from(await r.arrayBuffer());
        if (/text\/html/i.test(ct)) {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
          res.end(rewriteHtml(buf.toString("utf-8"), finalBase));
        } else if (/text\/css/i.test(ct)) {
          res.writeHead(200, { "Content-Type": "text/css; charset=utf-8" });
          res.end(rewriteCss(buf.toString("utf-8"), finalBase));
        } else {
          res.writeHead(r.status, { "Content-Type": ct, "Cache-Control": "public, max-age=60" });
          res.end(buf);
        }
      } catch (e: any) {
        res.writeHead(502, { "Content-Type": "text/html; charset=utf-8" });
        res.end(
          "<body style=\"margin:0;padding:24px;background:#18181a;color:#ddd;font:14px system-ui,sans-serif\">" +
          "<div style=\"font-weight:600;margin-bottom:6px\">Could not load " + esc(u.href) + "</div>" +
          "<div style=\"color:#8e8f96\">" + esc(String(e?.message ?? e)) + "</div></body>",
        );
      }
      return;
    }

    if (url.pathname === "/files" || url.pathname === "/file") {
      // Read-only browser over the live session's workspace, backing the
      // tools panel's "Workspace files" card. Paths are confined to the cwd.
      const base = await currentCwd();
      const rel = url.searchParams.get("dir") || url.searchParams.get("path") || "";
      const target = resolve(base, rel);
      if (target !== base && !target.startsWith(base + sep)) {
        res.writeHead(403, { "Content-Type": "text/plain" });
        res.end("outside the workspace");
        return;
      }
      if (url.pathname === "/files") {
        const ents = await readdirP(target, { withFileTypes: true }).catch(() => [] as any[]);
        const entries: { name: string; dir: boolean; size: number; path: string }[] = [];
        for (const e of ents.slice(0, 500)) {
          let size = 0;
          try { size = (await statP(join(target, e.name))).size; } catch { /* vanished */ }
          entries.push({ name: e.name, dir: e.isDirectory(), size, path: relative(base, join(target, e.name)) });
        }
        entries.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({
          cwd: base,
          path: target,
          parent: target === base ? null : relative(base, dirname(target)),
          entries,
        }));
        return;
      }
      let out: any = { path: target, text: null, truncated: false };
      try {
        const st = await statP(target);
        if (st.isFile()) {
          const buf = await readFileP(target);
          const slice = buf.subarray(0, 200_000);
          if (slice.includes(0)) out.text = null; // binary
          else { out.text = slice.toString("utf-8"); out.truncated = buf.length > slice.length; }
        }
      } catch (e: any) { out.error = String(e?.message ?? e); }
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(out));
      return;
    }

    if (url.pathname === "/history") {
      const dir = ctxRef ? dirname(ctxRef.sessionManager.getSessionFile() ?? "") : "";
      const f = url.searchParams.get("f") || "";
      const fp = isAbsolute(f) ? f : join(dir, f);
      let messages: any[] = [];
      try {
        for (const line of (await readFileP(fp, "utf-8")).split("\n")) {
          if (!line.trim()) continue;
          let e: any; try { e = JSON.parse(line); } catch { continue; }
          if (e.type === "message" && e.message) messages.push({ ...e.message, ts: e.timestamp });
        }
      } catch { /* missing file */ }
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ messages }));
      return;
    }

    if (url.pathname === "/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write("retry: 2000\n\n");
      // ?replay=0: the current UI rebuilds the transcript from get_messages and
      // get_state when it (re)connects, so old events must not be replayed as
      // live: a truncated replay would paint fragments out of order and its
      // stale responses would race the fresh ones. Older clients keep the replay.
      const skipReplay = url.searchParams.get("replay") === "0";
      // Job events are NOT replayed: the UI snapshots job state with job_list
      // right after connecting, and replaying old job_started lines would
      // resurrect jobs the user already cleared.
      if (!skipReplay) {
        for (const line of replay) {
          if (line.startsWith('{"type":"job_')) continue;
          res.write(`data: ${line}\n\n`);
        }
      }
      const write = (line: string) => { try { res.write(`data: ${line}\n\n`); } catch { /* gone */ } };
      clients.add(write);
      const ka = setInterval(() => { if (!res.writableEnded) res.write(": ping\n\n"); }, 15000);
      req.on("close", () => { clients.delete(write); clearInterval(ka); });
      return;
    }

    if (url.pathname === "/upload" && req.method === "POST") {
      // Raw body: the image bytes; mime type via X-Mime-Type or content-type.
      const mime = (req.headers["x-mime-type"] as string) || req.headers["content-type"] || "image/png";
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const data = Buffer.concat(chunks).toString("base64");
      handleCmd({ type: "prompt_image", message: req.headers["x-message"] ? decodeURIComponent(req.headers["x-message"] as string) : "", data, mimeType: mime.split(";")[0] });
      res.writeHead(204);
      res.end();
      return;
    }

    if (url.pathname === "/web_activity" && req.method === "POST") {
      // Loopback report from a pi-crew subagent (or automation child) that has
      // no bridge of its own; re-broadcast so the UI sees its web tools too.
      let body = "";
      for await (const chunk of req) body += chunk;
      try {
        const p = JSON.parse(body);
        if (p && p.type === "web_activity" && (p.phase === "start" || p.phase === "end")) {
          broadcast(p);
          res.writeHead(204);
          res.end();
        } else {
          res.writeHead(400, { "Content-Type": "text/plain" });
          res.end("bad web_activity payload");
        }
      } catch (err) {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end(String(err));
      }
      return;
    }

    // ---------- remote control ----------
    // The desktop shell arms a session, polls for commands the agent queued and
    // posts their results back. The global token check above covers every one of
    // these; /rc_poll additionally demands the arm nonce.
    if (url.pathname === "/rc_arm" && req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      let p: any = {};
      try { p = JSON.parse(body || "{}"); } catch { p = {}; }
      const nonce = typeof p.nonce === "string" ? p.nonce.trim() : "";
      if (!nonce || nonce.length > 128) {
        res.writeHead(400, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: false, error: "nonce required" }));
        return;
      }
      const at = Date.now();
      const sessionFile = (typeof p.sessionFile === "string" && p.sessionFile) || activeSessionFile();
      SHARED.rc.arm = { nonce, sessionFile, at, last: at, steps: 0 };
      SHARED.rc.queue.length = 0;
      SHARED.rc.inflight.clear();
      // A background chat runs in its own pi process: hand it the arm as well,
      // otherwise its rc_* tools would refuse to run.
      if (!MULTI_SESSION_CHILD) {
        const w = sessionWorkerForFile(sessionFile);
        if (w?.ready) postWorkerCmd(w, { type: "rc_arm", nonce, sessionFile });
      }
      res.writeHead(204);
      res.end();
      return;
    }

    if (url.pathname === "/rc_disarm" && req.method === "POST") {
      const file = SHARED.rc.arm?.sessionFile || null;
      if (SHARED.rc.arm) rcClear("user");
      if (!MULTI_SESSION_CHILD && file) {
        const w = sessionWorkerForFile(file);
        if (w?.ready) postWorkerCmd(w, { type: "rc_disarm" });
      }
      res.writeHead(204);
      res.end();
      return;
    }

    if (url.pathname === "/rc_request" && req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      let p: any = {};
      try { p = JSON.parse(body || "{}"); } catch { p = {}; }
      if (!rcActiveArm()) {
        res.writeHead(409, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: false, error: "remote control is not armed" }));
        return;
      }
      const id = String(p.id || "");
      if (!id) {
        res.writeHead(400, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: false, error: "id required" }));
        return;
      }
      const port = Number(p.port) || PORT;
      SHARED.rc.queue.push({
        id,
        tool: String(p.tool || ""),
        args: p.args && typeof p.args === "object" ? p.args : {},
        port,
        at: Date.now(),
      });
      if (SHARED.rc.queue.length > 50) SHARED.rc.queue.splice(0, SHARED.rc.queue.length - 50);
      SHARED.rc.inflight.set(id, port);
      res.writeHead(204);
      res.end();
      return;
    }

    if (url.pathname === "/rc_poll" && req.method === "GET") {
      const arm = rcActiveArm();
      const nonce = String(req.headers["x-rc-nonce"] || "");
      if (!arm || nonce !== arm.nonce) {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: false, error: "not_armed" }));
        return;
      }
      const next = SHARED.rc.queue.shift();
      if (!next) {
        res.writeHead(204);
        res.end();
        return;
      }
      arm.last = Date.now();
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ ok: true, id: next.id, tool: next.tool, args: next.args }));
      return;
    }

    if (url.pathname === "/rc_result" && req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      let p: any = {};
      try { p = JSON.parse(body || "{}"); } catch { p = {}; }
      const id = String(p.id || "");
      const port = SHARED.rc.inflight.get(id);
      SHARED.rc.inflight.delete(id);
      if (id && port !== undefined) {
        const rec = { type: "rc_result", id, ok: !!p.ok, data: p.data, error: p.error };
        if (Number(port) === PORT) {
          handleCmd(rec);
        } else {
          // The agent that asked for this command lives in a chat worker process.
          const owner: any = [...WORKERS.values()].find((w: any) => Number(w?.port) === Number(port));
          if (owner?.ready) {
            void workerRequest(owner, "/cmd", "POST", JSON.stringify(rec), 5000).catch((err: any) => {
              try { console.error("pi-remote: rc_result forward failed: " + String(err?.message || err)); } catch { /* ignore */ }
            });
          }
        }
      }
      res.writeHead(204);
      res.end();
      return;
    }

    if (url.pathname === "/cmd" && req.method === "POST") {
      // This endpoint drives the agent, so only the page we serve may post to it:
      // a cross-site request never carries a matching Origin, and a browser always
      // sends Sec-Fetch-Site. Clients with neither header (curl, the desktop shell,
      // a chat worker) are allowed.
      const secFetchSite = String(req.headers["sec-fetch-site"] || "").toLowerCase();
      const originHeader = req.headers["origin"];
      let sameOrigin = true;
      if (originHeader !== undefined) {
        const origin = String(originHeader).toLowerCase();
        const hostHeader = String(req.headers["host"] || "").toLowerCase();
        const loopback = ["http://127.0.0.1:" + PORT, "http://localhost:" + PORT];
        // Same-origin means the Origin host:port equals the Host this request
        // was sent to (covers a LAN phone when the bridge binds 0.0.0.0).
        sameOrigin = origin !== "null" && (hostHeader ? origin === "http://" + hostHeader : loopback.includes(origin));
      }
      if ((secFetchSite && secFetchSite !== "same-origin") || !sameOrigin) {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: false, error: "forbidden origin" }));
        return;
      }
      let body = "";
      for await (const chunk of req) body += chunk;
      try {
        handleCmd(JSON.parse(body));
        res.writeHead(204);
        res.end();
      } catch (err) {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end(String(err));
      }
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
  }

  // Several TUIs can run at once; the first one to bind owns the port.
  // If the owner dies, another TUI picks the port up on the next retry.
  // Within one process, /reload loads a second instance while the first
  // instance's socket still holds the port — take it back from ourselves.
  const REG: Set<any> = ((globalThis as any).__piRemoteServers ??= new Set());
  REG.add(server);
  function tryListen(): void {
    // Don't kick out the previous instance of THIS process (/reload):
    // its SSE clients reconnect in ~2 s and get the replay buffer, while a
    // phone WebView killed by a cold restart can be gone for minutes.
    for (const s of REG) { if (s !== server && !s.listening) continue; try { s.close(); } catch { /* already gone */ } }
    server.listen(PORT, HOST, () => {
      const addr = HOST === "0.0.0.0" ? lanAddress() : HOST;
      console.log(`pi-remote: token  ${TOKEN}   (${TOKEN_SOURCE})`);
      console.log(`pi-remote: open   http://${addr}:${PORT}/?token=${TOKEN}`);
      if (HOST === "0.0.0.0") {
        console.log(`pi-remote: LAN-exposed on :${PORT} - anyone holding the token can drive this agent`);
        console.log(`pi-remote: loopback only  ->  set PI_REMOTE_HOST=127.0.0.1`);
      }
    });
  }
  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      setTimeout(tryListen, 5000); // port taken (other TUI / server.mjs) — retry
    } else {
      console.log(`pi-remote: server error: ${err.message}`);
      setTimeout(tryListen, 5000);
    }
  });
  tryListen();

  // ---------- helper command: new session from the phone ----------
  pi.registerCommand("remote-new", {
    description: "Start a new session (used by the phone UI)",
    handler: async (_args, cmdCtx) => {
      cmdCtxRef = cmdCtx;
      // A replaced session is fresh: pi re-resolves its initial model and can
      // land on the built-in provider default instead of the model the user
      // picked. Capture the current model and restore it after the swap.
      let inheritModel: { provider: string; id: string } | null = null;
      try {
        const m: any = ctxRef?.model;
        const id = String(m?.id || "").trim();
        const provider = String(m?.provider || "").trim();
        if (id && provider) inheritModel = { provider, id };
      } catch { /* inherit nothing */ }
      // After a session replacement the captured pi and command ctx are STALE.
      // Everything that touches session state must run inside withSession and
      // use the ctx it hands us, never pi.getThinkingLevel() or cmdCtx.
      await cmdCtx.newSession({
        withSession: async (next: ExtensionContext) => {
          ctxRef = next;
          if (inheritModel) {
            try {
              const found = (next as any).modelRegistry?.find?.(inheritModel.provider, inheritModel.id);
              if (found) await pi.setModel(found);
            } catch { /* keep whatever pi resolved */ }
          }
          broadcast({ type: "session_switched", file: null });
          broadcast({
            type: "response", command: "get_state", success: true,
            data: {
              model: null,
              thinkingLevel: next.thinkingLevel ?? null,
              sessionFile: next.sessionManager.getSessionFile() ?? null,
              isStreaming: false,
            },
          });
        },
      });
    },
  });

  // ---------- helper command: switch session from the phone ----------
  // Only a command context has switchSession(); the path travels through
  // pendingSwitch so a Windows path with spaces never has to survive slash
  // command argument parsing.
  pi.registerCommand("remote-switch", {
    description: "Switch to another session (used by the phone UI)",
    handler: async (_args, cmdCtx) => {
      cmdCtxRef = cmdCtx;
      const file = pendingSwitch;
      pendingSwitch = null;
      if (!file) return;
      try {
        const res = await cmdCtx.switchSession(file, {
          withSession: async (next: ExtensionContext) => {
            ctxRef = next;
            broadcast({ type: "session_switched", file });
            broadcast({
              type: "response", command: "get_state", success: true,
              data: {
                model: null,
                thinkingLevel: next.thinkingLevel ?? null,
                sessionFile: file,
                isStreaming: false,
              },
            });
          },
        });
        if (res?.cancelled) broadcast({ type: "session_switch_error", file, message: "cancelled" });
      } catch (e: any) {
        broadcast({ type: "session_switch_error", file, message: String(e?.message ?? e) });
      }
    },
  });

  // ---------- helper commands for the session-control routes ----------
  // Everything below exists only on a command context, so each route dispatches
  // one of these and lets pi hand it the right context.
  pi.registerCommand("remote-reload", {
    description: "Reload extensions (used by the phone UI)",
    handler: async (_args, cmdCtx) => { cmdCtxRef = cmdCtx; await cmdCtx.reload(); },
  });

  pi.registerCommand("remote-tree", {
    description: "Navigate the session tree (used by the phone UI)",
    handler: async (_args, cmdCtx) => {
      cmdCtxRef = cmdCtx;
      const id = pendingTree;
      pendingTree = null;
      if (id) await cmdCtx.navigateTree(id);
    },
  });

  pi.registerCommand("remote-fork", {
    description: "Fork from an entry (used by the phone UI)",
    handler: async (_args, cmdCtx) => {
      cmdCtxRef = cmdCtx;
      const req = pendingFork;
      pendingFork = null;
      if (req) await cmdCtx.fork(req.id, { position: req.position });
    },
  });

  // Background chat workers must never run a second scheduler against the same
  // automations.json; the interactive hub process owns scheduled runs.
  if (!MULTI_SESSION_CHILD) {
    startAutomationScheduler();
    process.once("exit", stopAllWorkers);
  }
}

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp",
};

// The TUI writes every pasted image to %TEMP%\pi-clipboard-<uuid>.<ext>.
// Find the newest one (up to 2 min old) and read it as base64 ImageContent.
async function newestClipboardImage(): Promise<{ type: "image"; data: string; mimeType: string } | null> {
  const dir = process.env.TEMP || process.env.TMP || ".";
  try {
    const names = (await readdirP(dir)).filter((n) => n.startsWith("pi-clipboard-") && MIME_BY_EXT[extname(n).toLowerCase()]);
    let best: { path: string; mtime: number } | null = null;
    for (const name of names) {
      const p = join(dir, name);
      const st = await statP(p);
      if (!best || st.mtimeMs > best.mtime) best = { path: p, mtime: st.mtimeMs };
    }
    if (!best || Date.now() - best.mtime > 120000) return null; // only fresh pastes
    const data = await readFileP(best.path).then((b) => b.toString("base64"));
    return { type: "image", data, mimeType: MIME_BY_EXT[extname(best.path).toLowerCase()] };
  } catch {
    return null;
  }
}

function lanAddress(): string {
  for (const addrs of Object.values(networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === "IPv4" && !a.internal) return a.address;
    }
  }
  return "localhost";
}
