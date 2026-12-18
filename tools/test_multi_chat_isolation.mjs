import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Separate chats in one workspace must keep separate memory. Cross-chat
// inheritance is opt-in (APPELLO_SESSION_MEMORY_AUTOCARRY=1), not the default.
const root = fs.mkdtempSync(path.join(os.tmpdir(), "appello-chat-isolation-"));
process.env.APPELLO_SESSION_MEMORY_DIR = root;
delete process.env.APPELLO_SESSION_MEMORY_AUTOCARRY;

const mod = await import(pathToFileURL(path.resolve("product/extensions/session-memory.ts")).href);
const { workspaceHash, sessionKeyFor } = mod;

const handlers = new Map();
mod.default({ on(name, fn) { handlers.set(name, fn); }, registerCommand() {} });

const cwd = path.join(root, "workspace");
fs.mkdirSync(cwd, { recursive: true });
let branch = [];
let sessionFile = path.join(root, "sessions", "2026-01-01T00-00-00-000Z_chat_a.jsonl");
const makeCtx = () => ({
  model: { contextWindow: 65536, maxTokens: 16384, name: "fake" },
  sessionManager: {
    getCwd: () => cwd,
    getSessionFile: () => sessionFile,
    getSessionId: () => "chat",
    getBranch: () => branch.map((message, i) => ({ type: "message", id: String(i), message })),
  },
  ui: { notify() {} },
});

const chatA = [];
for (let i = 0; i < 8; i++) {
  chatA.push({ role: "user", content: [{ type: "text", text: `chat A request ${i} ` + "x".repeat(6000) }] });
  chatA.push({ role: "assistant", content: [{ type: "text", text: `chat A answer ${i} ` + "y".repeat(6000) }] });
}
branch = chatA;
const ctxA = makeCtx();
await handlers.get("session_start")({}, ctxA);
const resultA = await handlers.get("context")({ messages: branch }, ctxA);
assert.ok(resultA?.messages?.[0]?.content?.includes("chat A request"), "chat A should keep its own memory card");

// A new chat in the same workspace starts clean instead of copying chat A.
sessionFile = path.join(root, "sessions", "2026-01-01T00-01-00-000Z_chat_b.jsonl");
branch = [{ role: "user", content: [{ type: "text", text: "chat B independent task" }] }];
const ctxB = makeCtx();
await handlers.get("session_start")({}, ctxB);
const resultB = await handlers.get("context")({ messages: branch }, ctxB);
assert.equal(resultB, undefined, "a fresh chat must not receive another chat's memory card");
const stateDir = path.join(root, "workspaces", workspaceHash(cwd), "sessions");
const stateB = JSON.parse(fs.readFileSync(path.join(stateDir, `${sessionKeyFor(sessionFile)}.json`), "utf8"));
assert.equal(stateB.loadedFromPrevious, false, "fresh chat memory must not be marked inherited");
assert.ok(!JSON.stringify(stateB.facts).includes("chat A request"), "chat A facts must not leak into chat B");

// Existing sessions from older builds may contain auto-carried memory. On
// load with auto-carry off, that inherited content must be dropped and rebuilt
// from the chat's own transcript.
sessionFile = path.join(root, "sessions", "2026-01-01T00-02-00-000Z_chat_c.jsonl");
const stateC = JSON.parse(JSON.stringify(stateB));
Object.assign(stateC, {
  sessionFile,
  sessionId: "chat-c",
  sessionKey: sessionKeyFor(sessionFile),
  loadedFromPrevious: true,
  sourceSessionFile: "old-chat.jsonl",
  modelSummary: "OLD UNRELATED TASK SUMMARY",
  facts: {
    goal: "Old unrelated task",
    userRequests: ["old unrelated request"],
    decisions: [],
    files: [],
    commands: [],
    errors: [],
    todos: [],
  },
});
fs.writeFileSync(path.join(stateDir, `${sessionKeyFor(sessionFile)}.json`), JSON.stringify(stateC));
branch = [{ role: "user", content: [{ type: "text", text: "chat C independent task" }] }];
const ctxC = makeCtx();
await handlers.get("session_start")({}, ctxC);
await handlers.get("context")({ messages: branch }, ctxC);
const cleanC = JSON.parse(fs.readFileSync(path.join(stateDir, `${sessionKeyFor(sessionFile)}.json`), "utf8"));
assert.equal(cleanC.loadedFromPrevious, false, "legacy cross-chat inheritance must be cleared");
assert.equal(cleanC.modelSummary, "", "old cross-chat summary must be cleared");
assert.ok(!JSON.stringify(cleanC.facts).includes("old unrelated request"), "old cross-chat facts must be cleared");

console.log("multi-chat memory isolation: OK");
