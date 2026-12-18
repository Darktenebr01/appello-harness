// llama-shim: pretends to be Ollama on 11434, proxies to llama-server on 11435.
// Why: llama-server only speaks /v1/*. Ollama clients (pi, DeepSeek Harness)
// discover models by calling GET /api/tags, which llama-server answers with 404,
// so their model pickers show an empty or stale catalog. This answers the Ollama
// metadata endpoints and forwards everything else untouched, streaming included.
'use strict';

const http = require('http');

const SHIM_PORT = Number(process.env.SHIM_PORT || 11434);
const LLAMA_HOST = process.env.LLAMA_HOST || '127.0.0.1';
const LLAMA_PORT = Number(process.env.LLAMA_PORT || 11435);

// Filled at startup from the real server so the shim never hardcodes a name.
let modelId = 'qwen4-35b-a3b-uncensored';
let meta = { n_ctx: 65536, size: 0 };

function fetchMeta() {
  const req = http.request(
    { host: LLAMA_HOST, port: LLAMA_PORT, path: '/v1/models', method: 'GET', timeout: 5000 },
    (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => {
        try {
          const j = JSON.parse(body);
          const m = j.data && j.data[0];
          if (m && m.id) modelId = m.id;
          if (m && m.meta) meta = m.meta;
        } catch (_) {}
      });
    }
  );
  req.on('error', () => {});
  req.on('timeout', () => req.destroy());
  req.end();
}

const now = () => new Date().toISOString();

// llama-server reports the model as whatever --alias is, or the file path when
// no alias is given. Clients want a short bare name, so sanitise both cases.
function cleanName(id) {
  if (!id) return 'local-model';
  if (id.includes('/') || id.includes('\\')) {
    const base = id.split(/[\\/]/).pop();
    return base.replace(/\.gguf$/i, '');
  }
  return id;
}

function tagsPayload() {
  // ":latest" is Ollama's default tag; clients that expect the colon form find it,
  // and llama-server ignores the model field entirely.
  const bare = cleanName(modelId);
  const name = bare.includes(':') ? bare : bare + ':latest';
  return {
    models: [
      {
        name,
        model: name,
        modified_at: now(),
        size: meta.size || 0,
        digest: '',
        details: {
          parent_model: '',
          format: 'gguf',
          family: 'qwen4',
          families: ['qwen4'],
          parameter_size: '55.5B',
          quantization_level: 'Q4_K_M',
        },
      },
    ],
  };
}

function showPayload() {
  return {
    license: 'apache-2.0',
    modelfile: '# llama.cpp shim',
    parameters: 'num_ctx ' + (meta.n_ctx || 65536),
    template: '',
    details: tagsPayload().models[0].details,
    model_info: {
      'general.architecture': 'qwen4',
      'general.parameter_count': 55518065792,
      'qwen4.context_length': meta.n_ctx || 65536,
    },
    capabilities: ['completion', 'vision', 'thinking'],
  };
}

function sendJson(res, obj) {
  const s = JSON.stringify(obj);
  res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(s) });
  res.end(s);
}

// ---------- /api/chat -> /v1/chat/completions ----------
function toOpenAiChat(body) {
  const out = { model: body.model || cleanName(modelId), stream: !!body.stream };
  const opts = body.options || {};
  out.messages = (body.messages || []).map((m) => {
    // Ollama puts images as base64 strings in m.images[]
    if (m.images && m.images.length) {
      const parts = [];
      if (m.content) parts.push({ type: 'text', text: m.content });
      for (const img of m.images) {
        parts.push({ type: 'image_url', image_url: { url: 'data:image/png;base64,' + img } });
      }
      return { role: m.role, content: parts };
    }
    return { role: m.role, content: m.content };
  });
  if (opts.temperature !== undefined) out.temperature = opts.temperature;
  if (opts.top_p !== undefined) out.top_p = opts.top_p;
  if (opts.top_k !== undefined) out.top_k = opts.top_k;
  if (opts.num_predict !== undefined) out.max_tokens = opts.num_predict;
  if (opts.seed !== undefined) out.seed = opts.seed;
  if (body.tools) out.tools = body.tools;
  return out;
}

function pipeChat(req, res, body) {
  const payload = JSON.stringify(toOpenAiChat(body));
  const upstream = http.request(
    {
      host: LLAMA_HOST,
      port: LLAMA_PORT,
      path: '/v1/chat/completions',
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) },
    },
    (up) => {
      if (!body.stream) {
        let raw = '';
        up.on('data', (d) => (raw += d));
        up.on('end', () => {
          try {
            const j = JSON.parse(raw);
            const msg = j.choices[0].message || {};
            sendJson(res, {
              model: cleanName(modelId),
              created_at: now(),
              message: {
                role: 'assistant',
                content: msg.content || '',
                ...(msg.reasoning_content ? { thinking: msg.reasoning_content } : {}),
              },
              done: true,
              done_reason: j.choices[0].finish_reason || 'stop',
              prompt_eval_count: j.usage ? j.usage.prompt_tokens : 0,
              eval_count: j.usage ? j.usage.completion_tokens : 0,
            });
          } catch (e) {
            res.writeHead(502, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'bad upstream response: ' + e.message }));
          }
        });
        return;
      }

      // streaming: SSE -> NDJSON
      res.writeHead(200, {
        'content-type': 'application/x-ndjson',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      let buf = '';
      up.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') continue;
          try {
            const j = JSON.parse(data);
            const d = (j.choices && j.choices[0] && j.choices[0].delta) || {};
            if (d.content || d.reasoning_content) {
              res.write(
                JSON.stringify({
                  model: cleanName(modelId),
                  created_at: now(),
                  message: {
                    role: 'assistant',
                    content: d.content || '',
                    ...(d.reasoning_content ? { thinking: d.reasoning_content } : {}),
                  },
                  done: false,
                }) + '\n'
              );
            }
          } catch (_) {}
        }
      });
      up.on('end', () => {
        res.write(
          JSON.stringify({
            model: cleanName(modelId),
            created_at: now(),
            message: { role: 'assistant', content: '' },
            done: true,
            done_reason: 'stop',
          }) + '\n'
        );
        res.end();
      });
    }
  );
  upstream.on('error', (e) => {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'upstream down: ' + e.message }));
  });
  upstream.end(payload);
}

// ---------- generic passthrough ----------
function proxy(req, res, bodyBuf) {
  const headers = { ...req.headers, host: LLAMA_HOST + ':' + LLAMA_PORT };
  if (bodyBuf && bodyBuf.length) headers['content-length'] = bodyBuf.length;
  const up = http.request(
    { host: LLAMA_HOST, port: LLAMA_PORT, path: req.url, method: req.method, headers },
    (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    }
  );
  up.on('error', (e) => {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'upstream down: ' + e.message }));
  });
  if (bodyBuf && bodyBuf.length) up.write(bodyBuf);
  up.end();
}

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const bodyBuf = Buffer.concat(chunks);
    let body = null;
    if (bodyBuf.length) {
      try {
        body = JSON.parse(bodyBuf.toString('utf8'));
      } catch (_) {}
    }

    const url = req.url.split('?')[0];

    if (req.method === 'GET' && url === '/api/tags') return sendJson(res, tagsPayload());
    if (req.method === 'GET' && url === '/api/version') return sendJson(res, { version: '0.0.0-llamacpp-shim' });
    if (req.method === 'GET' && url === '/api/ps') return sendJson(res, { models: [] });
    if (req.method === 'POST' && (url === '/api/show')) return sendJson(res, showPayload());
    if (req.method === 'POST' && url === '/api/chat' && body) return pipeChat(req, res, body);
    if (req.method === 'HEAD' || req.method === 'GET') {
      if (url === '/') return sendJson(res, { status: 'llama-shim ok', upstream: LLAMA_PORT });
    }
    return proxy(req, res, bodyBuf);
  });
});

fetchMeta();
setInterval(fetchMeta, 15000);
server.listen(SHIM_PORT, '127.0.0.1', () => {
  console.log(`llama-shim listening on 127.0.0.1:${SHIM_PORT} -> ${LLAMA_HOST}:${LLAMA_PORT}`);
});

