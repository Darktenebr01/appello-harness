/**
 * Appello context guard
 *
 * Local and open-weight models can tokenize tool output far less efficiently
 * than English prose. A 50 KB registry/command dump can be ~48,000 model
 * tokens (Qwen4 tokenizes some Windows paths/output at nearly one token per
 * character). A single result like that can jump a 64K context straight to
 * 97%, after which pi's compaction has nothing useful to compact and the
 * next response is truncated.
 *
 * This extension protects the request in two layers:
 *  1. `tool_result` caps oversized tool output before it is persisted.
 *  2. `context` caps any oversized tool result already in the session and, if
 *     the previous usage is still over the safe input budget for the current
 *     model, trims all active tool results more aggressively for that request.
 *
 * Environment overrides:
 *   APPELLO_CONTEXT_GUARD=0                   disable the guard
 *   APPELLO_CONTEXT_GUARD_TOOL_CHARS=8000     normal per-result text cap
 *   APPELLO_CONTEXT_GUARD_EMERGENCY_CHARS=1500 emergency per-result cap
 *   APPELLO_CONTEXT_GUARD_SAFETY_TOKENS=8192  headroom reserve
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

function intEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

const ENABLED = process.env.APPELLO_CONTEXT_GUARD !== "0";
const TOOL_RESULT_CHARS = intEnv("APPELLO_CONTEXT_GUARD_TOOL_CHARS", 8000, 500, 200000);
const EMERGENCY_TOOL_CHARS = intEnv("APPELLO_CONTEXT_GUARD_EMERGENCY_CHARS", 1500, 200, 50000);
const SAFETY_TOKENS = intEnv("APPELLO_CONTEXT_GUARD_SAFETY_TOKENS", 8192, 1024, 100000);

type AnyPart = { type?: string; text?: string; [key: string]: any };

/** Per-tool cap. File reads are allowed more room than shell/search dumps. */
export function capForTool(toolName: string | undefined, emergency = false): number {
  const name = String(toolName || "").toLowerCase();
  if (emergency) {
    if (name === "read") return Math.max(EMERGENCY_TOOL_CHARS, Math.min(6000, TOOL_RESULT_CHARS));
    if (["bash", "powershell", "user_bash", "grep", "find", "ls"].includes(name)) return EMERGENCY_TOOL_CHARS;
    return Math.max(EMERGENCY_TOOL_CHARS, Math.min(2500, TOOL_RESULT_CHARS));
  }
  if (name === "read") return Math.max(TOOL_RESULT_CHARS, Math.min(24000, TOOL_RESULT_CHARS * 3));
  if (["bash", "powershell", "user_bash", "grep", "find", "ls"].includes(name)) return TOOL_RESULT_CHARS;
  return Math.max(TOOL_RESULT_CHARS, Math.min(12000, TOOL_RESULT_CHARS + 4000));
}

/** Truncate a text string to a character budget, keeping a head and tail and a clear notice. */
export function truncateText(text: string, maxChars: number): string {
  if (typeof text !== "string" || text.length <= maxChars) return text;
  if (maxChars <= 0) return "";
  const notice = `\n\n[... Appello context guard: output truncated (${text.length.toLocaleString()} chars total) to protect the model context. Re-run the command with a narrower filter or read the full output if needed. ...]\n\n`;
  const budget = Math.max(64, maxChars - notice.length);
  const head = Math.max(1, Math.floor(budget * 0.6));
  const tail = Math.max(0, budget - head);
  return text.slice(0, head) + notice + (tail > 0 ? text.slice(-tail) : "");
}

/**
 * Limit all text parts of a tool result to a combined character budget.
 * Images and other non-text parts are preserved.
 */
export function limitToolContent(content: any, maxChars: number): any {
  if (!Array.isArray(content)) return content;
  let remaining = maxChars;
  let changed = false;
  const out: AnyPart[] = [];
  for (const part of content as AnyPart[]) {
    if (!part || typeof part !== "object" || part.type !== "text" || typeof part.text !== "string") {
      out.push(part);
      continue;
    }
    const text = part.text;
    if (remaining <= 0) {
      if (text.length > 0) {
        out.push({
          ...part,
          text: `[Appello context guard: ${text.length.toLocaleString()} chars of earlier tool output omitted to protect the model context.]`,
        });
        changed = true;
      }
      continue;
    }
    if (text.length <= remaining) {
      out.push(part);
      remaining -= text.length;
      continue;
    }
    out.push({ ...part, text: truncateText(text, remaining) });
    remaining = 0;
    changed = true;
  }
  return changed ? out : content;
}

/** Cap oversized tool results already present in the active context. */
export function trimToolResults(messages: any[], emergency = false): any[] {
  if (!Array.isArray(messages) || !messages.length) return messages;
  let changed = false;
  const out = messages.map((message) => {
    if (!message || typeof message !== "object" || message.role !== "toolResult" || !Array.isArray(message.content)) {
      return message;
    }
    const content = limitToolContent(message.content, capForTool(message.toolName, emergency));
    if (content === message.content) return message;
    changed = true;
    return { ...message, content };
  });
  return changed ? out : messages;
}

/**
 * Rough, deliberately conservative input estimate for a provider payload. It
 * only needs to answer "is 1 token of output obviously wrong after the guard
 * shrank the context?" - exact tokenization belongs to the provider.
 */
export function estimatePayloadInputTokens(payload: any): number {
  let regularChars = 0;
  let toolChars = 0;
  let images = 0;
  const walk = (value: any, inTool = false) => {
    if (typeof value === "string") {
      if (inTool) toolChars += value.length;
      else regularChars += value.length;
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item, inTool);
      return;
    }
    if (!value || typeof value !== "object") return;
    if (value.type === "image_url" || value.type === "image") {
      const url = value.image_url?.url ?? value.url ?? "";
      if (typeof url === "string" && url.startsWith("data:")) { images++; return; }
      if (typeof value.data === "string") { images++; return; }
      if (typeof value.source?.data === "string") { images++; return; }
    }
    const isTool = inTool || value.role === "tool" || value.role === "toolResult";
    for (const [key, child] of Object.entries(value)) {
      if (key === "image_url" && typeof child === "object" && child && typeof (child as any).url === "string") {
        images++;
        continue;
      }
      if (key === "data" && typeof child === "string" && value.type === "image") {
        images++;
        continue;
      }
      walk(child, isTool);
    }
  };
  walk(payload?.messages, false);
  if (payload?.tools && Array.isArray(payload.tools)) walk(payload.tools, true);
  if (payload?.functions && Array.isArray(payload.functions)) walk(payload.functions, true);
  // Tool output (registry dumps, paths, code) tokenizes far worse than prose.
  const textTokens = Math.ceil(regularChars / 3) + Math.ceil(toolChars / 1.5);
  return textTokens + images * 1500;
}

export default function contextGuard(pi: ExtensionAPI): void {
  if (!ENABLED) return;

  // Future tool results: keep oversized output out of the saved session.
  pi.on("tool_result", async (event: any) => {
    const content = limitToolContent(event?.content, capForTool(event?.toolName, false));
    if (content !== event?.content) return { content };
  });

  // Every model request: also protect old sessions that already contain a
  // pathological tool result, and adapt to the current model's output reserve.
  pi.on("context", async (event: any, ctx: any) => {
    const original = event?.messages;
    if (!Array.isArray(original)) return;
    let messages = trimToolResults(original, false);
    try {
      const usage = ctx?.getContextUsage?.();
      const window = Number(ctx?.model?.contextWindow || usage?.contextWindow || 0);
      if (window > 0 && usage && Number.isFinite(usage.tokens) && usage.tokens > 0) {
        const maxTokens = Number(ctx?.model?.maxTokens || 0);
        const outputReserve = Math.min(Math.max(maxTokens, 0), Math.floor(window * 0.6));
        let target = window - outputReserve - SAFETY_TOKENS;
        target = Math.max(target, Math.floor(window * 0.2));
        if (usage.tokens > target) {
          messages = trimToolResults(messages, true);
        }
      }
    } catch {
      // Usage is advisory; the per-result cap above is always applied.
    }
    if (messages !== original) return { messages };
  });

  // pi computes its output cap from the last recorded usage. If an older turn
  // filled the window, that stale usage can clamp the next request to 1 token
  // even after this guard has shrunk the actual prompt. Restore a sane output
  // budget for that case (and only then).
  pi.on("before_provider_request", async (event: any, ctx: any) => {
    const payload = event?.payload;
    if (!payload || typeof payload !== "object") return;
    const keys = ["max_tokens", "max_completion_tokens", "max_output_tokens"].filter(
      (key) => Object.prototype.hasOwnProperty.call(payload, key) && typeof payload[key] === "number",
    );
    if (!keys.length) return;
    const current = Math.min(...keys.map((key) => Number(payload[key]) || 0));
    if (current >= 1024) return;
    const window = Number(ctx?.model?.contextWindow || 0);
    if (window <= 0) return;
    const modelCap = Number(ctx?.model?.maxTokens || 0) || Math.floor(window * 0.25);
    const estimate = estimatePayloadInputTokens(payload);
    const budget = Math.max(1024, Math.min(modelCap, Math.floor(window - estimate - SAFETY_TOKENS)));
    if (budget <= current) return;
    for (const key of keys) payload[key] = budget;
    try {
      ctx?.ui?.notify?.(
        `Context guard restored an output budget of ${budget.toLocaleString()} tokens after shrinking oversized tool output.`,
        "info",
      );
    } catch { /* notification is optional */ }
  });

  try {
    const anyPi = pi as any;
    if (typeof anyPi.registerCommand === "function") {
      anyPi.registerCommand("context-guard", {
        description: "Show Appello context-guard limits and current context usage",
        handler: async (_args: string, ctx: any) => {
          const usage = ctx?.getContextUsage?.();
          const msg = usage
            ? `Context guard active: tool results capped at ${TOOL_RESULT_CHARS} chars (emergency ${EMERGENCY_TOOL_CHARS}); context ${usage.tokens}/${usage.contextWindow} tokens (${Math.round(usage.percent || 0)}%).`
            : "Context guard active: oversized tool results are truncated before they reach the model.";
          try { ctx?.ui?.notify?.(msg, "info"); } catch { console.log(msg); }
        },
      });
    }
  } catch { /* host without commands */ }
}
