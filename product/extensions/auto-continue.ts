/**
 * auto-continue extension
 *
 * Pi's threshold compaction does not retry the interrupted turn
 * (`willRetry === false`), so a long task stops dead right after the context
 * is compacted and the user has to type "continue". This sends that
 * continuation for them, but only when the compaction actually interrupted
 * work in progress.
 *
 * Not handled here:
 *   - a user-typed `/compact` (reason "manual" with no pi-crew instructions)
 *     — the user asked for it, they did not ask to keep going.
 *   - `willRetry === true` — core retries the aborted turn on overflow itself.
 *
 * pi-crew's compaction guard calls ctx.compact() mid-turn at 75% context, which
 * aborts the running turn and only resumes when crew runs are in flight. For a
 * plain agent turn that leaves the assistant stopped mid-task, so those
 * compactions are recognised by their customInstructions (they always carry
 * "Prioritize keeping pi-crew run state ...") and treated as automatic.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const CONTINUATION_TEXT =
  "[auto-continue] The context was compacted automatically. Continue the task in progress from exactly where it stopped — do not restart it and do not repeat work already done.";

const COOLDOWN_MS = 30_000;
let lastSentAt = 0;
let crewGuardCompaction = false; // set by session_before_compact when pi-crew's guard fired

type AnyMessage = {
  role?: string;
  content?: unknown;
  stopReason?: string;
};

function hasToolCall(content: unknown): boolean {
  return Array.isArray(content) && content.some((b: any) => b?.type === "toolCall");
}

function hasText(content: unknown): boolean {
  if (typeof content === "string") return content.trim().length > 0;
  return (
    Array.isArray(content) &&
    content.some((b: any) => b?.type === "text" && typeof b?.text === "string" && b.text.trim().length > 0)
  );
}

/** Did the compaction interrupt unfinished work, rather than land after a finished answer? */
function wasMidTask(message: AnyMessage | undefined): boolean {
  if (!message) return false;
  switch (message.role) {
    case "toolResult":
    case "user":
      return true;
    case "assistant":
      if (hasToolCall(message.content)) return true;
      if (message.stopReason === "aborted" || message.stopReason === "error") return true;
      // empty response (the compaction aborted the call) - the task is not done
      if (!hasText(message.content)) return true;
      return false;
    default:
      return false;
  }
}

function lastMessageOf(branch: unknown): AnyMessage | undefined {
  if (!Array.isArray(branch)) return undefined;
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry: any = branch[i];
    if (entry?.type === "message" && entry.message) return entry.message as AnyMessage;
  }
  return undefined;
}

/** Did we already send a continuation recently in this branch? */
function alreadyContinued(branch: unknown): boolean {
  if (!Array.isArray(branch)) return false;
  let seen = 0;
  for (let i = branch.length - 1; i >= 0 && seen < 6; i--) {
    const entry: any = branch[i];
    if (entry?.type !== "message" || !entry.message) continue;
    seen++;
    const m = entry.message as AnyMessage;
    if (m.role !== "user") continue;
    const text = typeof m.content === "string"
      ? m.content
      : Array.isArray(m.content)
        ? m.content.filter((b: any) => b?.type === "text").map((b: any) => b.text).join("\n")
        : "";
    if (text.includes("[auto-continue]")) return true;
  }
  return false;
}

export default function autoContinue(pi: ExtensionAPI): void {
  // pi-crew's guard is the only automatic compactor that shows up as "manual"
  // (it calls ctx.compact()); its customInstructions are the tell.
  pi.on("session_before_compact", async (event: any) => {
    try {
      const ci = typeof event?.customInstructions === "string" ? event.customInstructions : "";
      crewGuardCompaction = event?.reason === "manual" && /pi-crew/i.test(ci);
    } catch { /* never break compaction */ }
  });

  // A failed compaction never reaches session_compact - drop the flag so the
  // next user-typed /compact is not mistaken for the pi-crew guard.
  pi.on("session_compact_failed", async () => {
    crewGuardCompaction = false;
  });

  pi.on("session_compact", async (event: any, ctx: any) => {
    try {
      const fromCrewGuard = crewGuardCompaction;
      crewGuardCompaction = false;
      if (event?.reason === "manual" && !fromCrewGuard) return; // user-typed /compact
      if (event?.willRetry === true) return;
      if (Date.now() - lastSentAt < COOLDOWN_MS) return;

      const branch = ctx?.sessionManager?.getBranch?.();
      const last = lastMessageOf(branch);
      if (!wasMidTask(last)) return;

      // Never stack our own continuation on top of one we already sent.
      if (alreadyContinued(branch)) return;

      const notify = (msg: string, kind: "info" | "warning") => {
        try { ctx?.ui?.notify?.(msg, kind); } catch { /* headless */ }
      };
      const benign = (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err ?? "");
        return /already processing a prompt/i.test(msg) || /use steer\(\) or followUp\(\)/i.test(msg);
      };
      const onError = (err: unknown) => {
        if (benign(err)) return; // pi-crew or the user already resumed
        notify("auto-continue after compaction failed: " + (err instanceof Error ? err.message : String(err)), "warning");
      };

      lastSentAt = Date.now();
      const sentOk = () => notify("Context compacted — continuing the task automatically.", "info");
      try {
        // Compaction fires while the agent is still processing. Without a
        // delivery mode pi rejects sendUserMessage with "Agent is already
        // processing..."; queue the continuation instead of losing the turn.
        const result = pi.sendUserMessage(CONTINUATION_TEXT, { deliverAs: "followUp" }) as unknown;
        if (result && typeof (result as any).then === "function") {
          (result as Promise<unknown>).then(sentOk, onError);
        } else {
          sentOk();
        }
      } catch (err) {
        onError(err);
      }
    } catch {
      /* a throwing handler must never break compaction */
    }
  });
}
