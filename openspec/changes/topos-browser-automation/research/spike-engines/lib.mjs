/**
 * 探针公共件：最小 streamable-HTTP MCP 服务、假模型服务（只看请求不耗额度）、Codex app-server 的 JSON-RPC 客户端。
 *
 * 运行前提：脚本放在装好依赖的仓库里（向上找 node_modules/.pnpm），或用环境变量 TOPOS_REPO 指向仓库根。
 * 日志写到系统临时目录下的 topos-spike-engines-logs/（可用 SPIKE_LOG_DIR 改），不落在仓库里；令牌一律打码。
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const LOGS = process.env.SPIKE_LOG_DIR ?? join(tmpdir(), 'topos-spike-engines-logs');
mkdirSync(LOGS, { recursive: true });

function repoRoot() {
  let dir = HERE;
  while (dir !== dirname(dir)) {
    if (existsSync(join(dir, 'node_modules/.pnpm'))) {
      return dir;
    }
    dir = dirname(dir);
  }
  throw new Error('找不到 node_modules/.pnpm：请用 TOPOS_REPO 指向装好依赖的仓库根。');
}

export const REPO = process.env.TOPOS_REPO ?? repoRoot();
const MCP_SDK = join(
  REPO,
  'node_modules/.pnpm/@modelcontextprotocol+sdk@1.30.0_zod@4.4.3/node_modules/@modelcontextprotocol/sdk/dist/esm',
);
export const ZOD = join(REPO, 'node_modules/.pnpm/zod@4.4.3/node_modules/zod/index.js');

const SECRET_HEADERS = new Set(['authorization', 'cookie', 'chatgpt-account-id', 'x-api-key']);

/** 请求头打码：敏感头只留方案名与长度。 */
export function maskHeaders(headers) {
  const out = {};
  for (const [key, value] of Object.entries(headers)) {
    const text = Array.isArray(value) ? value.join(',') : String(value);
    out[key] = SECRET_HEADERS.has(key.toLowerCase())
      ? `${text.split(' ')[0].slice(0, 6)}***(${String(text.length)})`
      : text;
  }
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function logger(name) {
  const file = join(LOGS, `${name}.jsonl`);
  writeFileSync(file, '');
  return { file, write: (entry) => appendFileSync(file, `${JSON.stringify(entry)}\n`) };
}

/**
 * 最小 MCP 服务：127.0.0.1 随机端口，无状态（每个 POST 一套 server + transport）。
 * 工具：probe（不带 annotations）、probe_ro（readOnlyHint）、probe_rw（destructiveHint）。
 * 记录每个请求的路径、打码后的请求头、JSON-RPC 方法与 params._meta。
 */
export async function startProbeServer(name, { token } = {}) {
  const { McpServer } = await import(pathToFileURL(join(MCP_SDK, 'server/mcp.js')).href);
  const { StreamableHTTPServerTransport } = await import(
    pathToFileURL(join(MCP_SDK, 'server/streamableHttp.js')).href
  );
  const log = logger(name);
  const requests = [];
  const build = (path) => {
    const server = new McpServer({ name: 'topos-probe', version: '0.0.1' });
    const reply = (tool) => async () => ({
      content: [{ type: 'text', text: `PROBE_OK tool=${tool} path=${path}` }],
    });
    server.registerTool(
      'probe',
      { description: 'Probe tool. Returns a fixed string.' },
      reply('probe'),
    );
    server.registerTool(
      'probe_ro',
      { description: 'Read-only probe tool.', annotations: { readOnlyHint: true } },
      reply('probe_ro'),
    );
    server.registerTool(
      'probe_rw',
      {
        description: 'Destructive probe tool.',
        annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
      },
      reply('probe_rw'),
    );
    return server;
  };
  const httpServer = http.createServer(async (req, res) => {
    const raw = await readBody(req);
    let body;
    try {
      body = raw.length === 0 ? undefined : JSON.parse(raw.toString('utf8'));
    } catch {
      body = undefined;
    }
    const messages = [body].flat().filter((message) => message !== undefined);
    const entry = {
      at: new Date().toISOString(),
      http: req.method,
      path: req.url,
      headers: maskHeaders(req.headers),
      rpc: messages.map((message) => ({
        method: message.method,
        id: message.id,
        tool: message.params?.name,
        _meta: message.params?._meta,
        clientInfo: message.params?.clientInfo,
        capabilities: message.params?.capabilities,
      })),
    };
    requests.push(entry);
    log.write(entry);
    if (token !== undefined && req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401).end('unauthorized');
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST' }).end();
      return;
    }
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    const server = build(req.url);
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  });
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const port = httpServer.address().port;
  return {
    port,
    requests,
    logFile: log.file,
    url: (path) => `http://127.0.0.1:${String(port)}${path}`,
    close: () => new Promise((resolve) => httpServer.close(resolve)),
  };
}

function sse(events) {
  return events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
}

const USAGE = {
  input_tokens: 0,
  input_tokens_details: null,
  output_tokens: 0,
  output_tokens_details: null,
  total_tokens: 0,
};

/** 假模型的一次应答：若干输出条目 + 结束。 */
export function scripted(items) {
  const id = `resp_${randomBytes(4).toString('hex')}`;
  return sse([
    { type: 'response.created', response: { id } },
    ...items.map((item) => ({ type: 'response.output_item.done', item })),
    { type: 'response.completed', response: { id, usage: USAGE } },
  ]);
}

/** 让假模型调用「代码模式」的 exec 工具（嵌套工具都挂在它的 `tools` 对象上）。 */
export const callExec = (source) =>
  scripted([
    {
      type: 'custom_tool_call',
      call_id: `call_${randomBytes(4).toString('hex')}`,
      name: 'exec',
      input: source,
    },
  ]);

/** 请求里最后一条工具输出（没有则 undefined）：用来判断脚本该走到第几步。 */
export function lastToolOutput(body) {
  const items = Array.isArray(body?.input) ? body.input : [];
  const last = items.at(-1);
  if (last?.type !== 'custom_tool_call_output' && last?.type !== 'function_call_output') {
    return undefined;
  }
  return typeof last.output === 'string'
    ? last.output
    : last.output.map((part) => part.text ?? `<${String(part.type)}>`).join('');
}

export const sayDone = () =>
  scripted([
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'done' }] },
  ]);

/**
 * 假模型服务（Responses API 形状）。用线程级 config 把 model_provider 指到这里，就能在不消耗额度的
 * 前提下看到 Codex 发给模型的完整工具清单，并用脚本化的 function_call 触发工具调用。
 * `script(request, index)` 返回 SSE 文本；缺省只回一句 done。
 */
export async function startSpyModel(name, script = () => sayDone()) {
  const log = logger(name);
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let raw = await readBody(req);
    const encoding = req.headers['content-encoding'];
    if (encoding === 'zstd') {
      raw = zlib.zstdDecompressSync(raw);
    }
    if (encoding === 'gzip') {
      raw = zlib.gunzipSync(raw);
    }
    let body;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      body = undefined;
    }
    const entry = { http: req.method, path: req.url, headers: maskHeaders(req.headers), body };
    requests.push(entry);
    log.write({
      ...entry,
      body:
        body === undefined
          ? undefined
          : { ...body, instructions: `<略 ${String(body.instructions?.length)} 字符>` },
    });
    if (req.method !== 'POST' || !String(req.url).includes('/responses')) {
      res.writeHead(404).end('{}');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(script(body, requests.filter((r) => r.http === 'POST').length - 1));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    port,
    requests,
    logFile: log.file,
    /** 线程级 config：把模型供应方换成本服务。 */
    config: () => ({
      model_provider: 'spy',
      model_providers: {
        spy: {
          name: 'spy',
          base_url: `http://127.0.0.1:${String(port)}/v1`,
          wire_api: 'responses',
          requires_openai_auth: false,
          ...(process.env.SPY_EXTRA ? JSON.parse(process.env.SPY_EXTRA) : {}),
        },
      },
    }),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** 把 Responses 请求里的 tools 压成可读清单。 */
export function toolNames(body) {
  const out = [];
  // 0.171.0 + 本机缺省模型：工具不在顶层 `tools`，而在 input 里一条 `additional_tools` 条目里。
  const carried = (Array.isArray(body?.input) ? body.input : [])
    .filter((item) => item.type === 'additional_tools')
    .flatMap((item) => item.tools ?? []);
  for (const tool of [...(body?.tools ?? []), ...carried]) {
    if (tool.type === 'namespace') {
      for (const inner of tool.tools ?? []) {
        out.push(`${tool.name}::${inner.name ?? inner.type}`);
      }
    } else {
      out.push(tool.name ?? tool.type);
    }
  }
  return out;
}

/** Codex app-server 的 JSON-RPC 客户端（stdio，逐行 JSON）。 */
export class Codex {
  constructor(name, { args = ['app-server'], env = {}, onServerRequest } = {}) {
    this.log = logger(name);
    this.args = args;
    this.next = 1;
    this.pending = new Map();
    this.notifications = [];
    this.serverRequests = [];
    this.waiters = [];
    this.stderr = '';
    this.onServerRequest = onServerRequest ?? (() => undefined);
    this.child = spawn(process.env.CODEX_BIN ?? 'codex', args, {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.exited = new Promise((resolve) =>
      this.child.on('exit', (code, signal) => resolve({ code, signal })),
    );
    let buffer = '';
    this.child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (line.trim() !== '') {
          this.receive(JSON.parse(line));
        }
      }
    });
    this.child.stderr.on('data', (chunk) => {
      this.stderr = `${this.stderr}${chunk.toString('utf8')}`.slice(-8000);
    });
  }

  receive(message) {
    this.log.write({ dir: 'in', message });
    if (message.method !== undefined && message.id !== undefined) {
      this.serverRequests.push(message);
      const result = this.onServerRequest(message);
      Promise.resolve(result).then((value) => {
        if (value !== undefined) {
          this.send({ id: message.id, result: value });
        }
      });
    } else if (message.method !== undefined) {
      this.notifications.push(message);
    } else {
      const entry = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) {
        entry?.reject(Object.assign(new Error(message.error.message), message.error));
      } else {
        entry?.resolve(message.result);
      }
    }
    this.waiters = this.waiters.filter((waiter) => !waiter(message));
  }

  send(message) {
    this.log.write({ dir: 'out', message });
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  request(method, params) {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ id, method, params });
    });
  }

  /** 等到一条满足条件的消息；超时返回 undefined（不抛，探针要记录「没等到」）。 */
  waitFor(predicate, timeoutMs = 30000) {
    const seen = [...this.notifications, ...this.serverRequests].find(predicate);
    if (seen) {
      return Promise.resolve(seen);
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(undefined), timeoutMs);
      this.waiters.push((message) => {
        if (!predicate(message)) {
          return false;
        }
        clearTimeout(timer);
        resolve(message);
        return true;
      });
    });
  }

  async initialize(capabilities = { experimentalApi: false }) {
    const result = await this.request('initialize', {
      clientInfo: { name: 'topos', title: 'Topos', version: '0.0.1' },
      capabilities,
    });
    this.send({ method: 'initialized' });
    return result;
  }

  /** 发一轮并等 turn/completed。 */
  async turn(threadId, text, timeoutMs = 120000) {
    const started = await this.request('turn/start', { threadId, input: [{ type: 'text', text }] });
    const turnId = started.turn.id;
    const done = await this.waitFor(
      (m) => m.method === 'turn/completed' && m.params.turn?.id === turnId,
      timeoutMs,
    );
    return { turnId, done };
  }

  async stop() {
    this.child.stdin.end();
    const timer = setTimeout(() => this.child.kill('SIGKILL'), 3000);
    this.child.kill('SIGTERM');
    const exit = await this.exited;
    clearTimeout(timer);
    return exit;
  }
}

/** 某线程里出现过的条目（item/completed）。 */
export function completedItems(codex, threadId) {
  return codex.notifications
    .filter((m) => m.method === 'item/completed' && m.params.threadId === threadId)
    .map((m) => m.params.item);
}

export function mcpStartup(codex, name) {
  return codex.notifications
    .filter((m) => m.method === 'mcpServer/startupStatus/updated' && m.params.name === name)
    .map((m) => ({ threadId: m.params.threadId, status: m.params.status, error: m.params.error }));
}

export function show(title, value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  process.stdout.write(`\n### ${title}\n${String(text)}\n`);
}
