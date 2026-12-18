/**
 * local-models extension
 *
 * Dynamic local model discovery: instead of hardcoding model ids in
 * models.json, this registers the `ollama` provider with a `refreshModels`
 * callback that asks whatever Ollama server is running on this machine for its
 * current model list. Pull or delete a model in Ollama and it shows up (or
 * disappears) the next time /model, the TUI model picker or the pi-remote
 * model menu refreshes.
 *
 * Endpoint: OLLAMA_HOST (e.g. "127.0.0.1:11434" or "http://host:11434"),
 * default http://127.0.0.1:11434.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const DEFAULT_OLLAMA = "http://127.0.0.1:11434";
const DEFAULT_CONTEXT = 32768;
const DEFAULT_MAX_TOKENS = 16384;
const PROBE_TIMEOUT_MS = 2500;
const SHOW_TIMEOUT_MS = 1500;
const MAX_MODELS = 64;
// "qwen3"/"qwen4" match qwen3:8b / qwen4-35b but not qwen38; same for r1 etc.
const REASONING_RE = /(?:^|[^a-z0-9])(?:qwen[34](?![0-9])|r1|qwq|reasoner|deepseek-r|thinking)/i;

export type LocalModel = {
  id: string;
  name: string;
  reasoning: boolean;
  input: string[];
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
  contextWindow: number;
  maxTokens: number;
  thinkingLevelMap?: Record<string, string | null>;
};

/** Normalize OLLAMA_HOST ("host:port", "http://host:port/") into a base URL. */
export function ollamaBaseUrl(env: Record<string, string | undefined> = process.env): string {
  const raw = String(env.OLLAMA_HOST || "").trim();
  if (!raw) return DEFAULT_OLLAMA;
  let base = raw.replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) base = "http://" + base;
  if (!/:\d+$/.test(base) && !/:\d+\//.test(base)) base += ":11434";
  return base;
}

function timeoutSignal(signal?: AbortSignal, ms: number): AbortSignal {
  const t = (AbortSignal as any).timeout ? (AbortSignal as any).timeout(ms) : new AbortController().signal;
  if (signal && (AbortSignal as any).any) return (AbortSignal as any).any([signal, t]);
  return t;
}

async function getJson(url: string, init: RequestInit, signal: AbortSignal): Promise<any> {
  const res = await fetch(url, { ...init, signal });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

/** Model ids from the OpenAI-compatible /v1/models list (preferred), else /api/tags. */
export async function listOllamaModelIds(base: string, signal: AbortSignal): Promise<string[]> {
  try {
    const payload = await getJson(`${base}/v1/models`, { method: "GET" }, signal);
    const ids = (Array.isArray(payload?.data) ? payload.data : [])
      .map((m: any) => String(m?.id || m?.name || "").trim())
      .filter(Boolean);
    if (ids.length) return Array.from(new Set(ids)).slice(0, MAX_MODELS);
  } catch { /* fall back to the native tags endpoint */ }
  try {
    const payload = await getJson(`${base}/api/tags`, { method: "GET" }, signal);
    const ids = (Array.isArray(payload?.models) ? payload.models : [])
      .map((m: any) => String(m?.name || m?.model || "").trim())
      .filter(Boolean);
    return Array.from(new Set(ids)).slice(0, MAX_MODELS);
  } catch {
    return [];
  }
}

type ModelHints = { contextWindow: number; family: string; reasoning: boolean; vision: boolean };

/** Best-effort /api/show read: context size and family for capability flags. */
export async function showOllamaModel(base: string, id: string, signal: AbortSignal): Promise<ModelHints> {
  const hints: ModelHints = { contextWindow: 0, family: "", reasoning: false, vision: false };
  try {
    const payload = await getJson(
      `${base}/api/show`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: id }) },
      timeoutSignal(signal, SHOW_TIMEOUT_MS),
    );
    const params = typeof payload?.parameters === "string" ? payload.parameters : "";
    const numCtx = params.match(/num_ctx\s+(\d+)/);
    if (numCtx) hints.contextWindow = Number(numCtx[1]) || 0;
    const info = payload?.model_info && typeof payload.model_info === "object" ? payload.model_info : {};
    if (typeof info["general.architecture"] === "string") hints.family = info["general.architecture"];
    if (!hints.contextWindow) {
      for (const [key, value] of Object.entries(info)) {
        if (key.endsWith(".context_length") && typeof value === "number" && value > 0) {
          hints.contextWindow = value;
          break;
        }
      }
    }
    const template = typeof payload?.template === "string" ? payload.template : "";
    const families = String(info["general.family"] || "") + " " + hints.family;
    hints.reasoning = REASONING_RE.test(id + " " + families + " " + template);
    hints.vision = /llava|vision|vl\b|minicpm-v|moondream|pixtral|gemma3/i.test(id + " " + families);
    // Ollama reports actual model modalities in /api/show capabilities
    // (e.g. ["completion", "vision"]). Trust that over name/architecture
    // guesses: a vision-capable model with a non-matching name (Qwen4 with
    // mmproj) was previously advertised as text-only to the model picker.
    const capabilities = Array.isArray(payload?.capabilities)
      ? payload.capabilities.map((c: any) => String(c).toLowerCase())
      : [];
    if (capabilities.some((c: string) => c === "thinking" || c === "reasoning" || c.includes("reasoning") || c.includes("thinking"))) {
      hints.reasoning = true;
    }
    if (capabilities.some((c: string) => c === "vision" || c === "image" || c.includes("vision") || c.includes("image") || c.includes("multimodal"))) {
      hints.vision = true;
    }
  } catch { /* metadata is optional */ }
  return hints;
}

function modelFromHints(id: string, hints: ModelHints): LocalModel {
  const contextWindow = hints.contextWindow > 0 ? hints.contextWindow : DEFAULT_CONTEXT;
  const reasoning = hints.reasoning || REASONING_RE.test(id);
  const vision = hints.vision || /llava|vision|vl|minicpm-v|moondream|pixtral|gemma3/i.test(id);
  return {
    id,
    name: id,
    reasoning,
    input: vision ? ["text", "image"] : ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow,
    maxTokens: Math.min(DEFAULT_MAX_TOKENS, contextWindow),
    ...(reasoning ? { thinkingLevelMap: { off: "off", low: "low", medium: "medium", high: "high", xhigh: "xhigh" } } : {}),
  };
}

/** Query a running Ollama server and turn its catalog into pi model definitions. */
export async function discoverOllamaModels(base: string, signal?: AbortSignal): Promise<LocalModel[]> {
  const ids = await listOllamaModelIds(base, timeoutSignal(signal, PROBE_TIMEOUT_MS));
  if (!ids.length) return [];
  const hints = await Promise.all(ids.map((id) => showOllamaModel(base, id, signal ?? new AbortController().signal)));
  return ids.map((id, i) => modelFromHints(id, hints[i]));
}

export default function localModels(pi: ExtensionAPI): void {
  const base = ollamaBaseUrl();
  pi.registerProvider("ollama", {
    name: "Ollama (local)",
    baseUrl: `${base}/v1`,
    apiKey: "ollama",
    api: "openai-completions",
    models: [],
    async refreshModels(context: any) {
      if (context && context.allowNetwork === false) return [];
      if (context?.signal?.aborted) return [];
      return discoverOllamaModels(base, context?.signal);
    },
  });
}
