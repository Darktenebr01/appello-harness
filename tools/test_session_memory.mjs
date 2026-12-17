import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "appello-session-memory-"));
process.env.APPELLO_SESSION_MEMORY_DIR = root;
process.env.APPELLO_SESSION_MEMORY_AUTOCARRY = "1";
const mod = await import(pathToFileURL(path.resolve("product/extensions/session-memory.ts")).href);
const { extractFacts, findTrimStart, computeMemoryBudget, buildMemoryCard, workspaceHash } = mod;

const facts = extractFacts([
  { role: "user", content: [{ type: "text", text: "Build the session memory feature" }] },
  {
    role: "assistant",
    content: [
      { type: "text", text: "I will inspect the extension hooks." },
      { type: "toolCall", id: "t1", name: "read", arguments: { path: "product/extensions/pi-remote.ts" } },
      { type: "toolCall", id: "t2", name: "write", arguments: { path: "product/extensions/session-memory.ts" } },
      { type: "toolCall", id: "t3", name: "bash", arguments: { command: "node --check file.ts" } },
      { type: "toolCall", id: "t4", name: "todo_write", arguments: { todos: [{ content: "Implement memory", status: "in_progress" }] } },
    ],
  },
  {
    role: "toolResult",
    toolCallId: "t2",
    toolName: "write",
    isError: true,
    content: [{ type: "text", text: "permission denied" }],
  },
]);
assert.equal(facts.goal, "Build the session memory feature");
assert.ok(facts.files.some((f) => f.action === "read" && f.path.endsWith("pi-remote.ts")));
assert.ok(facts.files.some((f) => f.action === "edited" && f.path.endsWith("session-memory.ts")));
assert.ok(facts.commands.some((c) => c.command.includes("node --check")));
assert.ok(facts.errors.some((e) => e.includes("permission denied")));
assert.deepEqual(facts.todos, ["Implement memory (in_progress)"]);

const budget = computeMemoryBudget({ contextWindow: 65536, maxTokens: 16384 });
assert.equal(budget?.recentTokens, 22528);
assert.ok(budget?.cardChars >= 5000);

const messages = [];
for (let i = 0; i < 8; i++) {
  messages.push({ role: "user", content: [{ type: "text", text: `request ${i} ` + "x".repeat(6000) }] });
  messages.push({ role: "assistant", content: [{ type: "text", text: `answer ${i} ` + "y".repeat(6000) }] });
}
const trim = findTrimStart(messages, budget.recentTokens);
assert.ok(trim.cut > 0, "long history should be trimmed");
assert.equal(messages[trim.cut].role, "user", "trim boundary must be a user turn");
assert.equal(
  findTrimStart([{ role: "system", content: "system prompt" }, { role: "user", content: "test" }], 100).cut,
  0,
  "a single short turn with a leading system message must not be archived",
);
const card = buildMemoryCard({
  facts,
  modelSummary: "summary text",
  archiveFiles: ["session.jsonl"],
  loadedFromPrevious: true,
  sourceSessionFile: "old.jsonl",
  updatedAt: Date.now(),
  memoryPath: "memory.md",
});
assert.ok(card.includes("Build the session memory feature"));
assert.ok(card.includes("Loaded from previous chat"));
assert.ok(card.includes("session.jsonl"));

// Hook flow with a fake host and a fake provider summary.
const handlers = new Map();
mod.default({ on(name, fn) { handlers.set(name, fn); }, registerCommand() {} });
const cwd = path.join(root, "workspace");
fs.mkdirSync(cwd, { recursive: true });
let branch = [];
let sessionFile = path.join(root, "sessions", "2026-01-01T00-00-00-000Z_aaaa.jsonl");
const makeCtx = () => ({
  model: { contextWindow: 65536, maxTokens: 16384, name: "fake" },
  sessionManager: {
    getCwd: () => cwd,
    getSessionFile: () => sessionFile,
    getSessionId: () => "aaaa",
    getBranch: () => branch.map((message, i) => ({ type: "message", id: String(i), message })),
  },
  ui: { notify() {} },
  modelRegistry: {
    streamSimple() {
      return { result: async () => ({ stopReason: "stop", content: [{ type: "text", text: "MODEL SUMMARY: built and tested." }] }) };
    },
  },
});
const ctx = makeCtx();
await handlers.get("session_start")({}, ctx);
branch = messages;
const result = await handlers.get("context")({ messages: branch }, ctx);
assert.ok(result?.messages?.[0]?.content?.includes("SESSION MEMORY"), "memory card must be injected");
assert.equal(result.messages[0].role, "system");
assert.ok(result.messages.length < branch.length + 1, "older messages must be removed");

const stateDir = path.join(root, "workspaces", workspaceHash(cwd), "sessions");
const jsonFile = fs.readdirSync(stateDir).find((f) => f.endsWith(".json"));
const state = JSON.parse(fs.readFileSync(path.join(stateDir, jsonFile), "utf8"));
assert.ok(state.archivedMessages > 0);
assert.ok(state.cardTokens > 0);
assert.equal(state.cardActive, true);

await handlers.get("agent_end")({ messages: branch }, ctx);
await new Promise((resolve) => setTimeout(resolve, 600));
const withSummary = JSON.parse(fs.readFileSync(path.join(stateDir, jsonFile), "utf8"));
assert.ok(withSummary.modelSummary.includes("MODEL SUMMARY"), "model summary should be stored");

// A new session in the same workspace inherits the previous memory.
sessionFile = path.join(root, "sessions", "2026-01-01T00-01-00-000Z_bbbb.jsonl");
branch = [];
const ctx2 = makeCtx();
await handlers.get("session_start")({}, ctx2);
const first = [{ role: "user", content: [{ type: "text", text: "continue from the previous chat" }] }];
const inherited = await handlers.get("context")({ messages: first }, ctx2);
assert.ok(inherited?.messages?.[0]?.content?.includes("Loaded from previous chat"), "new chat should load previous memory");

// Disabled workspace: no trimming or card.
fs.writeFileSync(path.join(root, "workspaces", workspaceHash(cwd), "disabled"), "off\n");
sessionFile = path.join(root, "sessions", "2026-01-01T00-02-00-000Z_cccc.jsonl");
branch = messages;
const disabled = await handlers.get("context")({ messages: branch }, makeCtx());
assert.equal(disabled, undefined, "disabled memory must not trim");

// A short chat with a leading system message must not archive it or inject a card.
fs.rmSync(path.join(root, "workspaces", workspaceHash(cwd), "disabled"));
sessionFile = path.join(root, "sessions", "2026-01-01T00-03-00-000Z_dddd.jsonl");
branch = [{ role: "system", content: "system prompt" }, { role: "user", content: "test" }];
const ctx3 = makeCtx();
await handlers.get("session_start")({}, ctx3);
const short = await handlers.get("context")({ messages: branch }, ctx3);
assert.equal(short, undefined, "a short single-turn chat should not inject memory");
const shortJson = fs.readdirSync(stateDir).find((f) => f.endsWith(".json") && f.startsWith("2026-01-01T00-03-00-000Z_dddd"));
assert.ok(shortJson, "short-session memory file should exist");
const shortState = JSON.parse(fs.readFileSync(path.join(stateDir, shortJson), "utf8"));
assert.equal(shortState.archivedMessages, 0);
assert.equal(shortState.cardActive, false);

fs.rmSync(root, { recursive: true, force: true });
console.log("session memory regression: OK");
