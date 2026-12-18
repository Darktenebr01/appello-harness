// Test for product/extensions/local-models.ts against a fake Ollama server.
// Run: node tools/test_local_models.mjs
import { createServer } from "node:http";

let failures = 0;
const ok = (cond, msg) => {
  if (cond) console.log("ok:", msg);
  else { console.error("FAIL:", msg); failures++; }
};

function startServer(handler) {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const out = handler(req.url, body, req.method);
        if (!out) { res.writeHead(404); res.end("{}"); return; }
        res.writeHead(out.status || 200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(out.body));
      });
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

const fake = await startServer((url, body, method) => {
  if (url === "/v1/models") {
    return { body: { object: "list", data: [{ id: "qwen4-35b-a3b-uncensored" }, { id: "qwen38-uncensored:latest" }] } };
  }
  if (url === "/api/show" && method === "POST") {
    const model = JSON.parse(body).model;
    if (model === "qwen4-35b-a3b-uncensored") {
      return { body: { parameters: "num_ctx 65536\ntemperature 0.7", model_info: { "general.architecture": "qwen4" }, template: "", capabilities: ["completion", "vision"] } };
    }
    return { body: { model_info: { "general.architecture": "llama", "llama.context_length": 131072 } } };
  }
  return null;
});

const tagsOnly = await startServer((url) => {
  if (url === "/api/tags") return { body: { models: [{ name: "llama3.2:3b" }, { name: "llava:7b" }] } };
  return null;
});

const capabilityServer = await startServer((url, body, method) => {
  if (url === "/v1/models") {
    return { body: { object: "list", data: [{ id: "mystery-model" }] } };
  }
  if (url === "/api/show" && method === "POST") {
    return { body: { model_info: { "general.architecture": "llama" }, template: "", capabilities: ["completion", "thinking"] } };
  }
  return null;
});

process.env.OLLAMA_HOST = `127.0.0.1:${fake.port}`;
const mod = await import("../product/extensions/local-models.ts");

ok(mod.ollamaBaseUrl({ OLLAMA_HOST: "" }) === "http://127.0.0.1:11434", "empty OLLAMA_HOST falls back to default");
ok(mod.ollamaBaseUrl({ OLLAMA_HOST: "10.0.0.5:5000" }) === "http://10.0.0.5:5000", "host:port gets an http scheme");
ok(mod.ollamaBaseUrl({ OLLAMA_HOST: "http://gpu-box" }) === "http://gpu-box:11434", "bare http host gets the Ollama port");

let registered = null;
const fakePi = { registerProvider: (id, cfg) => { registered = { id, cfg }; } };
mod.default(fakePi);
ok(registered && registered.id === "ollama", "registers the ollama provider");
ok(registered.cfg.baseUrl === `http://127.0.0.1:${fake.port}/v1`, "provider baseUrl uses OLLAMA_HOST");
ok(registered.cfg.api === "openai-completions" && registered.cfg.apiKey === "ollama", "provider speaks openai-completions with the dummy key");

const models = await registered.cfg.refreshModels({ signal: new AbortController().signal, allowNetwork: true });
ok(Array.isArray(models) && models.length === 2, "discovers the two running models");
const first = models.find((m) => m.id === "qwen4-35b-a3b-uncensored");
const second = models.find((m) => m.id === "qwen38-uncensored:latest");
ok(first && first.contextWindow === 65536 && first.reasoning === true, "num_ctx from /api/show becomes contextWindow; qwen4 flagged reasoning");
ok(first.maxTokens === 16384 && first.input.join() === "text,image", "capabilities vision becomes image input");
ok(second && second.contextWindow === 131072 && second.reasoning === false, "context_length read when num_ctx is absent; llama not reasoning");
ok(second && second.input.join() === "text", "model without vision capability stays text-only");

const blocked = await registered.cfg.refreshModels({ signal: new AbortController().signal, allowNetwork: false });
ok(Array.isArray(blocked) && blocked.length === 0, "allowNetwork:false skips the network");

// /api/tags fallback
const viaTags = await mod.discoverOllamaModels(`http://127.0.0.1:${tagsOnly.port}`);
ok(viaTags.length === 2 && viaTags.some((m) => m.id === "llama3.2:3b"), "/api/tags is used when /v1/models is missing");
ok(viaTags.some((m) => m.id === "llava:7b" && m.input.includes("image")), "vision-looking model gets image input");

const viaCapability = await mod.discoverOllamaModels(`http://127.0.0.1:${capabilityServer.port}`);
ok(viaCapability.length === 1 && viaCapability[0].reasoning === true, "capabilities thinking becomes reasoning");

// dead endpoint degrades to an empty list, never an exception
const dead = await mod.discoverOllamaModels("http://127.0.0.1:9");
ok(Array.isArray(dead) && dead.length === 0, "unreachable server yields no models");

fake.server.close(); tagsOnly.server.close(); capabilityServer.server.close();
console.log(failures ? `\n${failures} FAILED` : "\nALL GREEN");
process.exitCode = failures ? 1 : 0;
