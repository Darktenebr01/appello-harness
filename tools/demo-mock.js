/* Appello Harness live demo backend shim.
 * Inlined into docs/demo.html by tools/build_demo.py, before the real web UI
 * script. It replaces the same-origin bridge endpoints with an in-browser
 * simulation, so the page runs on static GitHub Pages with no server. */
(function () {
  "use strict";

  const VERSION = "appello-demo-1.2";
  const NOW = Date.now();
  const AGENT_DIR = "C:\\Users\\demo\\.pi\\agent";
  const WORKSPACE_PATH = "C:\\Users\\demo\\projects\\health-api";
  const CURRENT_SESSION_FILE = "C:\\Users\\demo\\.pi\\sessions\\health-api\\2026-12-15T12-01-00Z_health.jsonl";
  const realFetch = typeof window.fetch === "function" ? window.fetch.bind(window) : null;
  const clients = new Set();

  function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
  function uid(prefix) { return prefix + "_" + Math.random().toString(36).slice(2, 9); }
  function broadcast(ev) {
    const data = JSON.stringify(ev);
    for (const client of [...clients]) {
      try { client._dispatch(data); } catch (err) { console.error("demo SSE error", err); }
    }
  }
  function respond(command, data, success = true) {
    broadcast({ type: "response", command, success, data });
  }
  function respondLater(command, data, ms = 160, success = true) {
    setTimeout(() => respond(command, data, success), ms);
  }
  function jsonResponse(body, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }
  function textResponse(body, type = "text/plain") {
    return new Response(body, { status: 200, headers: { "content-type": type + "; charset=utf-8" } });
  }

  // ---------------------------------------------------------------------------
  // Fake EventSource. The real UI opens one /events connection and routes all
  // state through it; we dispatch the same JSON event shape locally.
  // ---------------------------------------------------------------------------
  class DemoEventSource {
    constructor(url) {
      this.url = String(url);
      this.readyState = 0;
      this.listeners = { message: [], open: [], error: [] };
      this.onmessage = null;
      this.onopen = null;
      this.onerror = null;
      clients.add(this);
      setTimeout(() => {
        if (this.readyState === 2) return;
        this.readyState = 1;
        const ev = { type: "open", target: this };
        try { if (typeof this.onopen === "function") this.onopen(ev); } catch (err) { console.error("demo open error", err); }
        for (const fn of this.listeners.open.slice()) {
          try { fn.call(this, ev); } catch (err) { console.error("demo open listener error", err); }
        }
      }, 10);
    }
    addEventListener(type, fn) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    }
    removeEventListener(type, fn) {
      const arr = this.listeners[type];
      if (!arr) return;
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    }
    _dispatch(data) {
      if (this.readyState === 2) return;
      const ev = { type: "message", data, target: this };
      try { if (typeof this.onmessage === "function") this.onmessage(ev); } catch (err) { console.error("demo message error", err); }
      for (const fn of (this.listeners.message || []).slice()) {
        try { fn.call(this, ev); } catch (err) { console.error("demo message listener error", err); }
      }
    }
    close() {
      this.readyState = 2;
      clients.delete(this);
    }
  }

  // ---------------------------------------------------------------------------
  // Sample sessions and conversation history
  // ---------------------------------------------------------------------------
  const workspaces = [
    { name: "health-api", path: WORKSPACE_PATH },
    { name: "docs-site", path: "C:\\Users\\demo\\projects\\docs-site" },
  ];
  const sessions = [
    {
      file: CURRENT_SESSION_FILE,
      cwd: WORKSPACE_PATH,
      mtime: NOW - 60000,
      size: 4210,
      count: 2,
      firstUser: "Add a /health endpoint to the Express server and run the tests in the background.",
      name: "Add /health endpoint",
    },
    {
      file: "C:\\Users\\demo\\.pi\\sessions\\health-api\\2026-12-15T10-20-00Z_settings.jsonl",
      cwd: WORKSPACE_PATH,
      mtime: NOW - 3 * 3600000,
      size: 2860,
      count: 2,
      firstUser: "Add a custom model provider form to Settings.",
      name: "Polish the Settings dialog",
    },
    {
      file: "C:\\Users\\demo\\.pi\\sessions\\docs-site\\2026-12-14T18-05-00Z_demo.jsonl",
      cwd: "C:\\Users\\demo\\projects\\docs-site",
      mtime: NOW - 24 * 3600000,
      size: 3100,
      count: 2,
      firstUser: "Write a live demo page for the website.",
      name: "Live demo copy",
    },
  ];
  let currentSessionFile = CURRENT_SESSION_FILE;
  const messagesBySession = new Map();
  messagesBySession.set(CURRENT_SESSION_FILE, [
    {
      id: "hist-user-1",
      role: "user",
      content: "Add a /health endpoint to the Express server and run the tests in the background.",
      ts: NOW - 260000,
    },
    {
      id: "hist-assistant-1",
      role: "assistant",
      ts: NOW - 245000,
      content: [
        { type: "thinking", thinking: "I'll add a small GET /health route and start the test suite in a background job." },
        {
          type: "text",
          text: "I added a `GET /health` route to `src/server.js` and started the test suite in the background.\n\nOpen **Environment → Background jobs** to watch the tests or stop the dev server. You can also try **Settings → Models** to add an API key or a custom provider.",
        },
      ],
    },
  ]);
  messagesBySession.set("C:\\Users\\demo\\.pi\\sessions\\health-api\\2026-12-15T10-20-00Z_settings.jsonl", [
    { id: "settings-user-1", role: "user", content: "Add a custom model provider form to Settings.", ts: NOW - 3 * 3600000 },
    {
      id: "settings-assistant-1",
      role: "assistant",
      ts: NOW - 3 * 3600000 + 20000,
      content: [{ type: "text", text: "The provider form is ready. It has **Third-party model provider** and **Custom model API** tabs, model rows with context/token/input/reasoning controls and a **Fetch available models** action. Open **Settings → Models** in this demo to try it." }],
    },
  ]);
  messagesBySession.set("C:\\Users\\demo\\.pi\\sessions\\docs-site\\2026-12-14T18-05-00Z_demo.jsonl", [
    { id: "docs-user-1", role: "user", content: "Write a live demo page for the website.", ts: NOW - 24 * 3600000 },
    {
      id: "docs-assistant-1",
      role: "assistant",
      ts: NOW - 24 * 3600000 + 30000,
      content: [{ type: "text", text: "The live demo wraps the real Appello Harness web UI with a small in-browser bridge shim. Nothing is sent to a server, so users can try the chat, model menu, Settings, and background jobs before installing." }],
    },
  ]);
  function currentMessages() { return messagesBySession.get(currentSessionFile) || []; }
  function sessionByFile(file) { return sessions.find((s) => s.file === file) || null; }
  function currentSession() { return sessionByFile(currentSessionFile) || sessions[0]; }
  function sessionsForApi() {
    return sessions.map((s) => {
      const msgs = messagesBySession.get(s.file) || [];
      return { ...s, current: s.file === currentSessionFile, count: msgs.length, size: 2048 + msgs.length * 300, mtime: s.mtime };
    });
  }
  function normPath(p) { return String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase(); }
  function syncSessionChrome() {
    const s = currentSession();
    if (!s) return;
    const label = s.name || s.firstUser || "New Session";
    const title = document.getElementById("sessTitle");
    if (title) { title.textContent = label; title.title = label; }
    const chip = document.getElementById("chipSession");
    if (chip) {
      const ws = workspaces.find((w) => normPath(w.path) === normPath(s.cwd));
      const clean = String(s.cwd || "").replace(/[\\/]+$/, "");
      chip.textContent = (ws && ws.name) || clean.split(/[\\/]/).filter(Boolean).pop() || "current workspace";
    }
  }

  let messageSeq = 100;
  function appendMessage(msg) {
    const list = messagesBySession.get(currentSessionFile);
    if (!list) return msg;
    list.push(msg);
    const s = currentSession();
    if (s) s.mtime = Date.now();
    return msg;
  }
  function cleanDemoPrompt(text) {
    let t = String(text || "");
    t = t.replace(/^Agent teamwork is on: use the installed multi-agent extensions \(pi-crew, pi-dev-team\) and delegate to teammates where it helps\.\n\n/, "");
    t = t.replace(/^Plan mode: work out the steps first and do not change anything yet\. Task: /, "");
    t = t.replace(/^Ongoing goal: [\s\S]*?\n\n/, "");
    return t;
  }

  // ---------------------------------------------------------------------------
  // Background jobs
  // ---------------------------------------------------------------------------
  const jobs = new Map();
  let jobSeq = 0;
  function publicJob(j) { return { ...j }; }
  function createJob(spec) {
    const job = {
      id: spec.id || ("job_demo_" + (++jobSeq)),
      command: spec.command,
      cwd: spec.cwd || WORKSPACE_PATH,
      shell: spec.shell || "bash",
      startedAt: spec.startedAt || Date.now(),
      status: spec.status || "running",
      code: spec.code == null ? null : spec.code,
      endedAt: spec.endedAt || null,
      output: spec.output || "",
      truncated: false,
    };
    jobs.set(job.id, job);
    return job;
  }
  function jobRunning(job) { return !!job && job.status === "running"; }
  function emitJobOutput(job, chunk) {
    if (!jobRunning(job)) return;
    job.output += chunk;
    broadcast({ type: "job_output", id: job.id, chunk });
  }
  function emitJobExit(job, status, code) {
    if (!job || job.endedAt) return;
    job.status = status;
    job.code = code == null ? null : code;
    job.endedAt = Date.now();
    broadcast({ type: "job_exited", id: job.id, code: job.code, status, endedAt: job.endedAt, output: job.output });
  }
  async function simulateNewJob(job) {
    await sleep(350);
    if (!jobRunning(job)) return;
    emitJobOutput(job, "$ " + job.command + "\n");
    const isLongRunning = /\b(npm|pnpm|yarn)\s+(run\s+)?(dev|serve|watch)\b/i.test(job.command)
      || /\bhttp\.server\b/i.test(job.command)
      || /(^|\s)(vite|webpack|nodemon)(\s|$)/i.test(job.command);
    if (isLongRunning) {
      await sleep(450);
      if (!jobRunning(job)) return;
      emitJobOutput(job, "ready - simulated server is listening (demo)\n");
      return;
    }
    await sleep(650);
    if (!jobRunning(job)) return;
    if (/\b(fail|error|broken)\b/i.test(job.command)) {
      emitJobOutput(job, "demo: simulated failure\n");
      emitJobExit(job, "exited", 1);
      return;
    }
    emitJobOutput(job, "working...\n");
    await sleep(1000);
    if (!jobRunning(job)) return;
    emitJobOutput(job, "done.\n");
    emitJobExit(job, "exited", 0);
  }
  function startJob(command, cwd) {
    const job = createJob({ command, cwd: cwd || WORKSPACE_PATH, status: "running", startedAt: Date.now() });
    broadcast({ type: "job_started", job: publicJob(job) });
    void simulateNewJob(job);
    return job;
  }
  function seedJobs() {
    createJob({
      id: "job_dev_server",
      command: "npm run dev -- --port 4173",
      status: "running",
      startedAt: NOW - 80000,
      output: "VITE v6.0.0 ready in 412 ms\nLocal: http://localhost:4173/\n",
    });
    createJob({
      id: "job_tests",
      command: "npm test -- --watch=false",
      status: "running",
      startedAt: NOW - 16000,
      output: "> health-api@1.2.0 test\n> node --test\n\n✔ GET /health returns 200 { ok: true }\n",
    });
    void (async () => {
      await sleep(6500);
      const j = jobs.get("job_tests");
      if (!jobRunning(j)) return;
      emitJobOutput(j, "✔ returns uptime field\n✔ 404 for unknown routes\n");
      await sleep(2500);
      const j2 = jobs.get("job_tests");
      if (!jobRunning(j2)) return;
      emitJobOutput(j2, "\n# tests 3\n# pass 3\n# duration_ms 1482\n");
      await sleep(400);
      emitJobExit(jobs.get("job_tests"), "exited", 0);
    })();
  }

  // ---------------------------------------------------------------------------
  // Model providers, settings and model registry simulation
  // ---------------------------------------------------------------------------
  function model(id, name, ctx, max, input, reasoning) {
    return { id, name, contextWindow: ctx, maxTokens: max, input: input || ["text"], reasoning: !!reasoning };
  }
  const providers = [
    {
      id: "deepseek", name: "DeepSeek", envConfigured: true, envSource: "environment", envLabel: "DEEPSEEK_API_KEY",
      storedAuth: "", custom: false, baseUrl: "https://api.deepseek.com", api: "openai-completions",
      supportsApiKey: true, supportsOAuth: false, configModels: [],
      catalogModels: [
        model("deepseek-flash", "DeepSeek V4.1 Flash", 1000000, 128000, ["text"], true),
        model("deepseek-reasoner", "DeepSeek R1", 128000, 65536, ["text"], true),
      ],
    },
    {
      id: "ollama", name: "Ollama (local)", envConfigured: true, envSource: "models_json_key", envLabel: "",
      storedAuth: "", custom: true, baseUrl: "http://127.0.0.1:11434/v1", api: "openai-completions",
      supportsApiKey: true, supportsOAuth: false, configModels: [
        { ...model("qwen4-35b-a3b-uncensored", "Qwen4 35B-A3B Uncensored", 65536, 32000, ["text", "image"], true), api: "", baseUrl: "" },
        { ...model("qwen38-uncensored:latest", "Qwen3.8-27B Uncensored", 65536, 16384, ["text"], true), api: "", baseUrl: "" },
      ],
      catalogModels: [],
    },
    {
      id: "openai", name: "OpenAI", envConfigured: false, envSource: "", envLabel: "", storedAuth: "",
      custom: false, baseUrl: "https://api.openai.com/v1", api: "openai-responses",
      supportsApiKey: true, supportsOAuth: false, configModels: [],
      catalogModels: [
        model("gpt-5", "GPT-5", 400000, 128000, ["text", "image"], true),
        model("gpt-5-mini", "GPT-5 mini", 400000, 128000, ["text", "image"], true),
      ],
    },
    {
      id: "anthropic", name: "Anthropic", envConfigured: false, envSource: "", envLabel: "", storedAuth: "",
      custom: false, baseUrl: "https://api.anthropic.com", api: "anthropic-messages",
      supportsApiKey: true, supportsOAuth: true, configModels: [],
      catalogModels: [
        model("claude-sonnet-4-5", "Claude Sonnet 4.5", 200000, 64000, ["text", "image"], true),
        model("claude-haiku-4-5", "Claude Haiku 4.5", 200000, 32000, ["text", "image"], true),
      ],
    },
    {
      id: "google", name: "Google", envConfigured: false, envSource: "", envLabel: "", storedAuth: "",
      custom: false, baseUrl: "https://generativelanguage.googleapis.com/v1beta", api: "google-generative-ai",
      supportsApiKey: true, supportsOAuth: false, configModels: [],
      catalogModels: [
        model("gemini-2.5-pro", "Gemini 2.5 Pro", 1000000, 65536, ["text", "image"], true),
        model("gemini-2.5-flash", "Gemini 2.5 Flash", 1000000, 65536, ["text", "image"], true),
      ],
    },
    {
      id: "xai", name: "xAI", envConfigured: false, envSource: "", envLabel: "", storedAuth: "",
      custom: false, baseUrl: "https://api.x.ai/v1", api: "openai-completions",
      supportsApiKey: true, supportsOAuth: false, configModels: [],
      catalogModels: [
        model("grok-4", "Grok 4", 256000, 64000, ["text", "image"], true),
        model("grok-4-fast", "Grok 4 Fast", 256000, 64000, ["text", "image"], true),
      ],
    },
    {
      id: "groq", name: "Groq", envConfigured: false, envSource: "", envLabel: "", storedAuth: "",
      custom: false, baseUrl: "https://api.groq.com/openai/v1", api: "openai-completions",
      supportsApiKey: true, supportsOAuth: false, configModels: [],
      catalogModels: [
        model("llama-4-scout", "Llama 4 Scout", 131072, 32768, ["text"], false),
        model("llama-4-maverick", "Llama 4 Maverick", 131072, 32768, ["text", "image"], false),
      ],
    },
  ];
  function providerById(id) { return providers.find((p) => p.id === id) || null; }
  function providerConfigured(p) { return !!(p && (p.envConfigured || p.storedAuth === "api_key")); }
  function effectiveModels(p) {
    const byId = new Map();
    for (const m of p.catalogModels || []) byId.set(m.id, m);
    for (const m of p.configModels || []) byId.set(m.id, m);
    return [...byId.values()];
  }
  function publicProvider(p) {
    const configured = providerConfigured(p);
    return {
      id: p.id,
      name: p.name,
      configured,
      authSource: p.storedAuth === "api_key" ? "stored" : (configured ? (p.envSource || "") : ""),
      authLabel: p.storedAuth === "api_key" ? "API key" : (configured ? (p.envLabel || "") : ""),
      storedAuth: p.storedAuth || "",
      custom: !!p.custom,
      baseUrl: p.baseUrl || "",
      api: p.api || "",
      hasConfigApiKey: p.storedAuth === "api_key",
      supportsApiKey: p.supportsApiKey !== false,
      supportsOAuth: !!p.supportsOAuth,
      modelCount: effectiveModels(p).length,
      configModels: (p.configModels || []).map((m) => ({ ...m, api: m.api || "", baseUrl: m.baseUrl || "" })),
    };
  }
  function normalizeConfiguredModel(m) {
    const id = String((m && m.id) || "").trim();
    if (!id) return null;
    const input = Array.isArray(m.input) ? m.input.filter((x) => x === "text" || x === "image") : ["text"];
    if (!input.includes("text")) input.unshift("text");
    return {
      id,
      name: String(m.name || id).trim() || id,
      reasoning: !!m.reasoning,
      input,
      contextWindow: Number(m.contextWindow) > 0 ? Math.round(Number(m.contextWindow)) : 128000,
      maxTokens: Number(m.maxTokens) > 0 ? Math.round(Number(m.maxTokens)) : 16384,
      api: "",
      baseUrl: "",
    };
  }
  function availableModels() {
    const out = [];
    for (const p of providers) {
      if (!providerConfigured(p)) continue;
      for (const m of effectiveModels(p)) {
        out.push({
          provider: p.id,
          providerName: p.name,
          id: m.id,
          name: m.name,
          reasoning: !!m.reasoning,
          input: m.input || ["text"],
          contextWindow: m.contextWindow || 128000,
        });
      }
    }
    return out;
  }
  function settingsObject() {
    return {
      defaultProvider: state.model.provider,
      defaultModel: state.model.id,
      theme: "dark",
      packages: state.teamwork
        ? ["npm:pi-crew", "npm:pi-dev-team", "npm:pi-auto-compact"]
        : ["npm:pi-auto-compact"],
    };
  }
  function settingsSnapshot() {
    return {
      ok: true,
      providers: providers.map(publicProvider),
      currentModel: { ...state.model },
      agentDir: AGENT_DIR,
      paths: {
        models: AGENT_DIR + "\\models.json",
        auth: AGENT_DIR + "\\auth.json",
        settings: AGENT_DIR + "\\settings.json",
      },
      errors: { models: "", auth: "" },
      settings: settingsObject(),
    };
  }
  function modelDefinition(providerId, modelId) {
    const p = providerById(providerId);
    if (!p) return null;
    return effectiveModels(p).find((m) => m.id === modelId) || null;
  }
  function syncUsageContext() {
    const def = modelDefinition(state.model.provider, state.model.id);
    if (def && def.contextWindow) {
      state.usage.contextWindow = def.contextWindow;
    }
  }
  function refreshModelSelection(providerId, modelId) {
    const p = providerById(providerId);
    const m = p ? effectiveModels(p).find((x) => x.id === modelId) : null;
    if (!p || !m) return false;
    state.model = { id: m.id, name: m.name, provider: p.id };
    syncUsageContext();
    broadcast({ type: "model_select", model: { ...state.model } });
    return true;
  }
  function saveProvider(rec) {
    const id = String(rec.providerId || rec.id || "").trim();
    if (!id) { respondLater("save_provider", { ok: false, error: "Provider ID is required." }); return; }
    let p = providerById(id);
    const custom = !!rec.custom;
    if (!p) {
      p = {
        id, name: id, envConfigured: false, envSource: "", envLabel: "", storedAuth: "",
        custom, baseUrl: "", api: "openai-completions", supportsApiKey: true, supportsOAuth: false,
        configModels: [], catalogModels: [],
      };
      providers.push(p);
    }
    if (custom) {
      p.custom = true;
      p.name = String(rec.name || "").trim() || p.name || id;
      p.baseUrl = String(rec.baseUrl || "").trim();
      p.api = String(rec.api || p.api || "openai-completions");
      p.supportsApiKey = true;
      p.supportsOAuth = false;
      p.configModels = Array.isArray(rec.models) ? rec.models.map(normalizeConfiguredModel).filter(Boolean) : [];
    } else if (Array.isArray(rec.models)) {
      p.configModels = rec.models.map(normalizeConfiguredModel).filter(Boolean);
    }
    if (rec.apiKey && String(rec.apiKey).trim()) p.storedAuth = "api_key";
    if (rec.clearApiKey) p.storedAuth = "";
    if (state.model.provider === id) {
      const m = effectiveModels(p).find((x) => x.id === state.model.id);
      if (m) state.model.name = m.name;
    }
    respondLater("save_provider", { ok: true, providerId: id }, 280);
    setTimeout(() => broadcast({ type: "model_settings_changed" }), 280);
  }
  function setApiKey(rec) {
    const id = String(rec.providerId || "").trim();
    const p = providerById(id);
    if (!p) { respondLater("set_api_key", { ok: false, error: "Unknown provider." }); return; }
    if (rec.clear) {
      p.storedAuth = "";
    } else {
      const key = String(rec.apiKey || "").trim();
      if (!key) { respondLater("set_api_key", { ok: false, error: "API key is required." }); return; }
      p.storedAuth = "api_key";
    }
    respondLater("set_api_key", { ok: true, providerId: id, cleared: !!rec.clear }, 220);
    setTimeout(() => broadcast({ type: "model_settings_changed" }), 220);
  }
  function deleteProvider(rec) {
    const id = String(rec.providerId || "").trim();
    const i = providers.findIndex((p) => p.id === id && p.custom);
    if (i < 0) { respondLater("delete_provider", { ok: false, error: "Only a custom provider can be removed." }); return; }
    providers.splice(i, 1);
    respondLater("delete_provider", { ok: true, providerId: id }, 220);
    setTimeout(() => broadcast({ type: "model_settings_changed" }), 220);
  }
  function fetchProviderModels(rec) {
    const id = String(rec.providerId || "demo").trim();
    const p = providerById(id);
    const prettyName = String(id || "Demo").split(/[-_.]+/).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ") || "Demo";
    const name = (p && p.name) || prettyName;
    const base = (id || "demo").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "demo";
    const extra = [
      { id: base + "-demo-mini", name: name + " Mini", contextWindow: 128000, maxTokens: 32768, input: ["text"] },
      { id: base + "-demo-pro", name: name + " Pro", contextWindow: 1000000, maxTokens: 128000, input: ["text", "image"] },
    ];
    respondLater("fetch_provider_models", { ok: true, models: extra }, 700);
  }
  function openConfigFile(rec) {
    const file = rec.file === "auth" ? "auth.json" : rec.file === "settings" ? "settings.json" : "models.json";
    respondLater("open_config_file", { ok: true, path: AGENT_DIR + "\\" + file }, 120);
  }

  // ---------------------------------------------------------------------------
  // Simulated chat streaming
  // ---------------------------------------------------------------------------
  const state = {
    model: { id: "deepseek-flash", name: "DeepSeek V4.1 Flash", provider: "deepseek" },
    thinkingLevel: "high",
    teamwork: true,
    isStreaming: false,
    usage: {
      input: 18400, output: 2140, cacheRead: 92000, cacheWrite: 0, cacheHitRate: 83.3,
      contextTokens: 24800, contextPercent: 2.48, contextWindow: 1000000,
    },
    goal: { text: "", paused: false, achieved: false, createdAt: null, achievedAt: null, turns: 0, maxTurns: 40, summary: "", blocked: "" },
  };
  function usageSnapshot() {
    const u = state.usage;
    const total = u.contextTokens || 0;
    const cw = u.contextWindow || 1000000;
    return { ...u, contextPercent: cw ? (total / cw) * 100 : 0 };
  }
  function stateSnapshot() {
    return {
      model: { ...state.model },
      thinkingLevel: state.thinkingLevel,
      sessionFile: currentSessionFile,
      isStreaming: state.isStreaming,
      usage: usageSnapshot(),
      goal: { ...state.goal },
      teamwork: state.teamwork,
    };
  }
  let activeTurn = null;
  let generating = false;
  let pendingPrompts = [];
  function currentMessagesArray() { return messagesBySession.get(currentSessionFile) || []; }
  function makeReply(text) {
    const low = String(text || "").toLowerCase();
    if (/\b(background|background task|dev server|watch)\b/.test(low) || (/\btests?\b/.test(low) && /\b(run|start|watch|background)\b/.test(low))) {
      startJob("npm test -- --watch=false");
      return {
        thinking: "The user wants a long-running task. I'll start a tracked background job so it appears in the Environment card and keeps running after this reply.",
        text: "Started **npm test -- --watch=false** as a background job. Open **Environment → Background jobs** to watch its output, copy it, or stop it.\n\nWhile it runs, keep typing here — try sending another message now to see the queue.",
      };
    }
    if (/\b(settings?|api key|provider|model|custom endpoint|models)\b/.test(low)) {
      return {
        thinking: "The user is asking about configuration. I should point them to the Settings dialog and the Models tab.",
        text: "Open **Settings → Models** (click the connection status in the sidebar or choose **More → Settings**).\n\nThere you can:\n\n- add an API key to a built-in provider\n- click **Add model provider** for a third-party provider\n- choose **Custom model API** to add an endpoint and its models\n- click **Fetch available models** to try a demo model list\n\nSaved providers become available in the **Model** pill without restarting the demo.",
      };
    }
    if (/\b(hello|hi|hey)\b/.test(low)) {
      return {
        thinking: "A short greeting is enough.",
        text: "Hello! This is a simulated Appello Harness session. Try **Settings → Models**, expand **Environment → Background jobs**, or ask me to run the tests in the background.",
      };
    }
    if (/health|express|endpoint/.test(low)) {
      return {
        thinking: "The user is asking about the health endpoint, so I'll show the route with a short code sample.",
        text: "Here is the health route from this demo session:\n\n```js\napp.get(\"/health\", (req, res) => {\n  res.json({\n    ok: true,\n    uptime: process.uptime()\n  });\n});\n```\n\nIn the real app the pi agent edits files with tools and streams the tool output here. In this browser demo only the chat UI is simulated.",
      };
    }
    return {
      thinking: "This is a simulated assistant response. I'll answer briefly and point to the hands-on features.",
      text: "This is a simulated reply — the live demo runs entirely in your browser.\n\nHere is a small example of the rendered markdown:\n\n```js\nfor (let i = 0; i < 3; i++) {\n  console.log(\"Appello Harness demo\", i);\n}\n```\n\nTry asking me to **run the tests in the background**, or open **Settings → Models** and add a provider.",
    };
  }
  async function runTurn(text) {
    if (generating) { pendingPrompts.push(text); return; }
    const turn = { aborted: false, dead: false };
    activeTurn = turn;
    generating = true;
    state.isStreaming = true;
    const userMsg = { id: "m" + (++messageSeq), role: "user", content: text, ts: Date.now() };
    appendMessage(userMsg);
    broadcast({ type: "message_start", message: userMsg });
    broadcast({ type: "agent_start" });
    const reply = makeReply(text);
    broadcast({ type: "message_start", message: { role: "assistant", content: [] } });
    const chunkSize = 3;
    let sentThinking = "";
    let sentText = "";
    let aborted = false;
    if (reply.thinking) {
      for (let i = 0; i < reply.thinking.length; i += chunkSize) {
        await sleep(16);
        if (turn.dead) return;
        if (turn.aborted) { aborted = true; break; }
        const delta = reply.thinking.slice(i, i + chunkSize);
        sentThinking += delta;
        broadcast({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", delta } });
      }
    }
    if (!aborted) {
      for (let i = 0; i < reply.text.length; i += chunkSize) {
        await sleep(16);
        if (turn.dead) return;
        if (turn.aborted) { aborted = true; break; }
        const delta = reply.text.slice(i, i + chunkSize);
        sentText += delta;
        broadcast({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta } });
      }
    }
    if (turn.dead) return;
    const finalText = aborted ? sentText : reply.text;
    const finalThinking = aborted ? sentThinking : reply.thinking;
    const parts = [];
    if (finalThinking) parts.push({ type: "thinking", thinking: finalThinking });
    if (finalText) parts.push({ type: "text", text: finalText });
    const outputTokens = Math.max(1, Math.round(finalText.length / 4));
    const inputTokens = Math.max(1, Math.round(String(text).length / 4));
    state.usage.output += outputTokens;
    state.usage.input += inputTokens;
    state.usage.contextTokens = (state.usage.contextTokens || 0) + outputTokens + inputTokens;
    const assistantMsg = { id: "m" + (++messageSeq), role: "assistant", content: parts, ts: Date.now(), usage: { input: inputTokens, output: outputTokens, cacheRead: 0, cacheWrite: 0 } };
    if (parts.length) appendMessage(assistantMsg);
    broadcast({ type: "message_end", message: assistantMsg });
    await sleep(120);
    if (turn.dead) return;
    state.isStreaming = false;
    broadcast({ type: "agent_end" });
    await sleep(220);
    if (turn.dead) return;
    broadcast({ type: "agent_settled", aborted: turn.aborted || aborted });
    activeTurn = null;
    generating = false;
    if ((turn.aborted || aborted) && pendingPrompts.length) pendingPrompts = [];
    schedulePending();
  }
  function schedulePending() {
    if (!pendingPrompts.length) return;
    setTimeout(() => {
      if (generating || activeTurn || !pendingPrompts.length) return;
      const text = pendingPrompts.shift();
      void runTurn(text);
    }, 450);
  }
  function queueUserPrompt(text) {
    const clean = String(text || "").trim();
    if (!clean) return;
    if (generating) { pendingPrompts.push(clean); return; }
    void runTurn(clean);
  }
  function abortTurn() {
    if (activeTurn) activeTurn.aborted = true;
    pendingPrompts = [];
  }
  function stopGenerationSilently() {
    if (activeTurn) {
      activeTurn.aborted = true;
      activeTurn.dead = true;
    }
    activeTurn = null;
    generating = false;
    state.isStreaming = false;
    pendingPrompts = [];
  }

  // ---------------------------------------------------------------------------
  // Demo workspace files and export
  // ---------------------------------------------------------------------------
  const fileTree = new Map();
  const fileContents = new Map();
  const srcDir = WORKSPACE_PATH + "\\src";
  fileTree.set(WORKSPACE_PATH, [
    { name: "src", dir: true, path: srcDir, size: 0 },
    { name: "package.json", dir: false, path: WORKSPACE_PATH + "\\package.json", size: 412 },
    { name: "README.md", dir: false, path: WORKSPACE_PATH + "\\README.md", size: 920 },
    { name: "health-report.txt", dir: false, path: WORKSPACE_PATH + "\\health-report.txt", size: 240 },
  ]);
  fileTree.set(srcDir, [
    { name: "server.js", dir: false, path: srcDir + "\\server.js", size: 1840 },
    { name: "health.test.js", dir: false, path: srcDir + "\\health.test.js", size: 1260 },
  ]);
  fileContents.set(WORKSPACE_PATH + "\\package.json", "{\n  \"name\": \"health-api\",\n  \"version\": \"1.2.0\",\n  \"scripts\": {\n    \"dev\": \"vite --port 4173\",\n    \"test\": \"node --test\",\n    \"lint\": \"eslint .\"\n  }\n}\n");
  fileContents.set(WORKSPACE_PATH + "\\README.md", "# Health API\n\nA tiny Express service used in the Appello Harness live demo.\n\n## Endpoints\n\n- `GET /health` - returns `{ ok, uptime }`\n");
  fileContents.set(WORKSPACE_PATH + "\\health-report.txt", "GET /health -> 200 { ok: true, uptime: 42.1 }\nGET /missing -> 404\ntests: 3 passed, 0 failed\n");
  fileContents.set(srcDir + "\\server.js", "import express from \"express\";\n\nconst app = express();\n\napp.get(\"/health\", (req, res) => {\n  res.json({ ok: true, uptime: process.uptime() });\n});\n\nexport default app;\n");
  fileContents.set(srcDir + "\\health.test.js", "import test from \"node:test\";\nimport assert from \"node:assert/strict\";\n\ntest(\"GET /health returns ok\", async () => {\n  assert.equal(1 + 1, 2);\n});\n");
  function filesPayload(dir) {
    const target = dir || WORKSPACE_PATH;
    const entries = fileTree.get(target) || [];
    return {
      path: target,
      parent: target === WORKSPACE_PATH ? null : WORKSPACE_PATH,
      entries: entries.map((e) => ({ ...e })),
    };
  }
  function messageText(m) {
    if (typeof m.content === "string") return m.content;
    return (m.content || []).filter((p) => p && p.type === "text").map((p) => p.text).join("\n");
  }
  function exportMarkdown() {
    const s = currentSession();
    let out = "# " + ((s && (s.name || s.firstUser)) || "Appello Harness demo session") + "\n\n";
    for (const m of currentMessagesArray()) {
      out += (m.role === "user" ? "## User\n\n" : "## Assistant\n\n") + messageText(m) + "\n\n";
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Bridge command handling
  // ---------------------------------------------------------------------------
  const demoCommands = [];
  function buildGoal() { return { ...state.goal }; }
  function newSession() {
    stopGenerationSilently();
    const file = "C:\\Users\\demo\\.pi\\sessions\\health-api\\" + new Date().toISOString().replace(/[:.]/g, "-") + "_demo.jsonl";
    sessions.push({
      file, cwd: WORKSPACE_PATH, mtime: Date.now(), size: 0, count: 0,
      firstUser: "", name: "New Session",
    });
    messagesBySession.set(file, []);
    currentSessionFile = file;
    syncSessionChrome();
    broadcast({ type: "session_switched", file });
  }
  function switchSession(file) {
    if (!sessionByFile(file)) return false;
    stopGenerationSilently();
    currentSessionFile = file;
    syncSessionChrome();
    broadcast({ type: "session_switched", file });
    return true;
  }
  function handleCommand(rec) {
    if (!rec || !rec.type) return;
    const type = rec.type;
    switch (type) {
      case "get_state": return respond("get_state", stateSnapshot());
      case "get_messages": return respond("get_messages", { messages: currentMessagesArray() });
      case "get_goal": return respond("get_goal", { goal: buildGoal() });
      case "get_commands": return respond("get_commands", { commands: demoCommands });
      case "get_skills": return respond("get_skills", { skills: [], roots: [], at: Date.now(), cwd: WORKSPACE_PATH });
      case "get_memory": return respond("get_memory", { files: [], searched: [], at: Date.now(), cwd: WORKSPACE_PATH });
      case "get_changelog": return respond("get_changelog", { text: "# Appello Harness 1.2\n\nThis is the interactive browser demo. It runs entirely in your browser with simulated sessions, jobs and model providers.\n\nTry Settings -> Models, Environment -> Background jobs, or send a message." });
      case "get_themes": return respond("get_themes", { themes: ["dark"] });
      case "get_scoped_models": return respond("get_scoped_models", { scoped: [] });
      case "get_tree": return respond("get_tree", { entries: [] });
      case "get_settings": return respond("get_settings", { settings: settingsObject() });
      case "get_settings_state": return respond("get_settings_state", settingsSnapshot());
      case "get_tools": return respond("get_tools", { active: ["bash", "read", "write", "edit", "background_job", "goal_complete"], all: ["bash", "read", "write", "edit", "background_job", "goal_complete"] });
      case "get_available_models": return respond("get_available_models", { models: availableModels() });
      case "get_available_thinking_levels": return respond("get_available_thinking_levels", { levels: ["off", "minimal", "low", "medium", "high", "xhigh"] });
      case "get_session_stats": return respond("get_session_stats", { stats: { contextTokens: state.usage.contextTokens, contextWindow: state.usage.contextWindow } });
      case "set_model":
        refreshModelSelection(String(rec.provider || ""), String(rec.modelId || ""));
        return respond("set_model", null);
      case "cycle_model": {
        const models = availableModels();
        const idx = models.findIndex((m) => m.provider === state.model.provider && m.id === state.model.id);
        if (idx >= 0 && models.length) {
          const next = models[(idx + 1) % models.length];
          refreshModelSelection(next.provider, next.id);
        }
        return respond("cycle_model", null);
      }
      case "set_thinking_level":
        state.thinkingLevel = String(rec.level || "high");
        broadcast({ type: "thinking_level_select", level: state.thinkingLevel });
        return respond("set_thinking_level", null);
      case "cycle_thinking_level": {
        const levels = ["off", "minimal", "low", "medium", "high", "xhigh"];
        const i = levels.indexOf(state.thinkingLevel);
        state.thinkingLevel = levels[(i + 1 + levels.length) % levels.length];
        broadcast({ type: "thinking_level_select", level: state.thinkingLevel });
        return respond("cycle_thinking_level", null);
      }
      case "set_teamwork":
        state.teamwork = !!rec.enabled;
        broadcast({ type: "teamwork", enabled: state.teamwork });
        return respond("set_teamwork", { ok: true });
      case "set_theme":
        return respond("set_theme", null);
      case "set_goal":
        state.goal = {
          text: String(rec.text || "").trim(), paused: false, achieved: false,
          createdAt: rec.text ? Date.now() : null, achievedAt: null, turns: 0, maxTurns: 40, summary: "", blocked: "",
        };
        broadcast({ type: "goal_changed", goal: buildGoal() });
        return respond("set_goal", null);
      case "pause_goal":
        state.goal.paused = !!rec.paused;
        broadcast({ type: "goal_changed", goal: buildGoal() });
        return respond("pause_goal", null);
      case "clear_goal":
        state.goal = { text: "", paused: false, achieved: false, createdAt: null, achievedAt: null, turns: 0, maxTurns: 40, summary: "", blocked: "" };
        broadcast({ type: "goal_changed", goal: buildGoal() });
        return respond("clear_goal", null);
      case "prompt": {
        const text = String(rec.message || "");
        if (text.startsWith("!&")) {
          startJob(text.slice(2).trim());
        } else if (text.startsWith("!")) {
          const command = text.slice(1).trim();
          broadcast({ type: "bash_result", command, output: demoBash(command), code: 0 });
        } else if (text === "/reload") {
          /* simulated reload: nothing to do */
        } else {
          queueUserPrompt(cleanDemoPrompt(rec.message || ""));
        }
        return respond("prompt", null);
      }
      case "prompt_image":
        return respond("prompt_image", null);
      case "abort":
        abortTurn();
        return respond("abort", null);
      case "job_start": {
        const command = String(rec.command || "").trim();
        if (!command) return respond("job_start", null, false);
        const job = startJob(command, rec.cwd ? String(rec.cwd) : undefined);
        return respond("job_start", publicJob(job));
      }
      case "job_list":
        return respondLater("job_list", { jobs: [...jobs.values()].map(publicJob) }, 260);
      case "job_kill": {
        const job = jobs.get(String(rec.id || ""));
        if (job && job.status === "running") {
          job.status = "killed";
          job.code = null;
          job.endedAt = Date.now();
          broadcast({ type: "job_exited", id: job.id, code: null, status: "killed", endedAt: job.endedAt, output: job.output });
        }
        return respond("job_kill", null);
      }
      case "job_clear": {
        const gone = [];
        for (const [id, job] of [...jobs.entries()]) {
          if (job.status === "running") continue;
          jobs.delete(id);
          gone.push(id);
        }
        if (gone.length) broadcast({ type: "job_cleared", ids: gone });
        return respond("job_clear", null);
      }
      case "new_session":
        newSession();
        return respond("new_session", null);
      case "switch_session": {
        const file = String(rec.file || "");
        if (!switchSession(file)) return respond("switch_session", null, false);
        return respond("switch_session", null);
      }
      case "rename_session": {
        const s = currentSession();
        const name = String(rec.name || "").trim();
        if (s) {
          s.name = name;
          s.mtime = Date.now();
          broadcast({ type: "session_renamed", file: s.file, name });
          syncSessionChrome();
        }
        return respond("rename_session", null);
      }
      case "delete_session": {
        const file = String(rec.file || "");
        const idx = sessions.findIndex((s) => s.file === file);
        if (idx >= 0) {
          sessions.splice(idx, 1);
          messagesBySession.delete(file);
          if (currentSessionFile === file) {
            currentSessionFile = (sessions[0] && sessions[0].file) || CURRENT_SESSION_FILE;
            syncSessionChrome();
            broadcast({ type: "session_switched", file: currentSessionFile });
          }
          broadcast({ type: "session_deleted", file });
        }
        return respond("delete_session", null);
      }
      case "save_provider": return saveProvider(rec);
      case "set_api_key": return setApiKey(rec);
      case "delete_provider": return deleteProvider(rec);
      case "fetch_provider_models": return fetchProviderModels(rec);
      case "open_config_file": return openConfigFile(rec);
      case "open_folder":
      case "open_terminal":
      case "open_url":
      case "trust":
      case "compact":
      case "fork":
      case "navigate_tree":
      case "quit":
      case "extension_ui_response":
        return respond(type, null);
      case "add_workspace":
        return respond(type, null);
      default:
        return respond(type, null);
    }
  }
  function demoBash(command) {
    const c = String(command || "").trim();
    const low = c.toLowerCase();
    if (low === "ls" || low === "dir" || low === "ls -la") {
      return "src\npackage.json\nREADME.md\nhealth-report.txt";
    }
    if (low === "pwd") return WORKSPACE_PATH;
    if (low === "git status" || low === "git status --short") return "On branch main\nnothing to commit, working tree clean";
    if (low === "node -v") return "v22.19.0";
    if (low === "npm -v") return "10.9.2";
    if (low.startsWith("echo ")) return c.slice(5);
    if (low === "npm test" || low === "npm test -- --watch=false") return "> health-api@1.2.0 test\n> node --test\n\n✔ GET /health returns 200\n✔ returns uptime field\n✔ 404 for unknown routes\n\n3 passing";
    if (low.startsWith("cat ")) {
      const p = c.slice(4).trim().replace(/^["']|["']$/g, "");
      return fileContents.get(p) || fileContents.get(WORKSPACE_PATH + "\\" + p) || "(demo: file not found)";
    }
    return "(demo) ran: " + c;
  }

  // ---------------------------------------------------------------------------
  // HTTP + SSE shims
  // ---------------------------------------------------------------------------
  window.EventSource = DemoEventSource;
  window.fetch = function demoFetch(input, init) {
    const raw = typeof input === "string" ? input : (input && input.url) || "";
    let url;
    try { url = new URL(raw, location.href); } catch { return realFetch ? realFetch(input, init) : Promise.reject(new Error("bad url")); }
    const local = location.protocol === "file:" || url.origin === location.origin;
    if (!local) return realFetch ? realFetch(input, init) : Promise.reject(new Error("demo is offline"));
    const p = url.pathname;
    if (p === "/cmd" && String((init && init.method) || "GET").toUpperCase() === "POST") {
      let rec = {};
      try { rec = JSON.parse(String((init && init.body) || "{}")); } catch { rec = {}; }
      setTimeout(() => {
        try { handleCommand(rec); } catch (err) {
          console.error("demo command error", err);
          respond(rec && rec.type, { error: String((err && err.message) || err) }, false);
        }
      }, 5);
      return Promise.resolve(jsonResponse({ ok: true }));
    }
    if (p === "/sessions") return Promise.resolve(jsonResponse({ sessions: sessionsForApi(), workspaces: workspaces.slice() }));
    if (p === "/version") return Promise.resolve(jsonResponse({ version: VERSION }));
    if (p === "/files") return Promise.resolve(jsonResponse(filesPayload(url.searchParams.get("dir"))));
    if (p === "/file") {
      const path = url.searchParams.get("path") || "";
      const text = fileContents.get(path);
      return Promise.resolve(jsonResponse(text == null ? { text: null } : { text }));
    }
    if (p === "/export") return Promise.resolve(textResponse(exportMarkdown(), "text/markdown"));
    if (p === "/upload-file") {
      const name = url.searchParams.get("name") || "upload.bin";
      return Promise.resolve(jsonResponse({ ok: true, name, path: WORKSPACE_PATH + "\\" + name }));
    }
    if (p === "/history") return Promise.resolve(jsonResponse({}));
    return Promise.resolve(jsonResponse({ error: "Demo endpoint not available: " + p }, 404));
  };
  document.addEventListener("click", (e) => {
    const a = e.target && e.target.closest && e.target.closest("a[href='/export']");
    if (!a) return;
    e.preventDefault();
    const blob = new Blob([exportMarkdown()], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "appello-demo-session.md";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, true);

  // Start the simulated background jobs after all helpers exist.
  seedJobs();
})();
