import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";

const mod = await import(pathToFileURL(path.resolve("product/extensions/context-guard.ts")).href);

const huge = "registry-path-dump ".repeat(4000);
const content = [
  { type: "text", text: huge },
  { type: "image", data: "AAAA", mimeType: "image/png" },
];
const limited = mod.limitToolContent(content, 8000);
assert.ok(limited !== content, "oversized content must be replaced");
const limitedText = limited.filter((p) => p.type === "text").map((p) => p.text).join("");
assert.ok(limitedText.length < huge.length, "text should shrink");
assert.ok(limitedText.includes("Appello context guard"), "truncation notice should be visible");
assert.equal(limited.filter((p) => p.type === "image").length, 1, "image parts must survive");

const bigBash = { role: "toolResult", toolName: "bash", content: [{ type: "text", text: huge }] };
const trimmedBash = mod.trimToolResults([bigBash], false)[0];
const bashText = trimmedBash.content[0].text;
assert.ok(bashText.length < 9000, "bash result should use the tool cap, not the raw size");
assert.ok(mod.capForTool("read") > mod.capForTool("bash"), "file reads get more room than shell dumps");

const bigRead = { role: "toolResult", toolName: "read", content: [{ type: "text", text: huge }] };
const trimmedRead = mod.trimToolResults([bigRead], false)[0];
assert.ok(trimmedRead.content[0].text.length > bashText.length, "read cap should be larger than bash cap");

const emergency = mod.trimToolResults([bigBash], true)[0];
assert.ok(emergency.content[0].text.length < bashText.length, "emergency cap should be tighter");

// Fake host: verify both handlers run and restore a sane output budget.
const handlers = new Map();
const fakePi = {
  on(name, fn) { handlers.set(name, fn); },
  registerCommand() {},
};
mod.default(fakePi);
const ctx = {
  model: { contextWindow: 65536, maxTokens: 16384 },
  getContextUsage: () => ({ tokens: 61000, contextWindow: 65536, percent: 93 }),
  ui: { notify() {} },
};
const contextResult = await handlers.get("context")({ messages: [bigBash] }, ctx);
assert.ok(contextResult && contextResult.messages, "context handler must trim a poisoned session");
assert.ok(contextResult.messages[0].content[0].text.length < 2000, "over-budget usage uses emergency cap");

const toolResult = await handlers.get("tool_result")({ toolName: "bash", content: content });
assert.ok(toolResult && toolResult.content, "tool_result handler must cap output before saving");
assert.ok(toolResult.content[0].text.length < 9000, "tool_result cap should be enforced");

const payload = {
  max_completion_tokens: 1,
  messages: [{ role: "user", content: "continue" }],
  tools: [{ type: "function", function: { name: "bash", description: "run a command" } }],
};
await handlers.get("before_provider_request")({ payload }, ctx);
assert.ok(payload.max_completion_tokens > 1024, "stale usage must not clamp the next request to 1 output token");
assert.ok(mod.estimatePayloadInputTokens(payload) > 0, "input estimate should be available");
assert.ok(mod.truncateText("abc", 100) === "abc", "short text is untouched");

console.log("context guard regression: OK");
