/**
 * 推理预算的注入口：一个只改请求体、不改别的本地转发器。
 *
 * ## 它为什么必须存在
 *
 * 控制变量实验要对齐的那个变量（推理预算）**在两条引擎上都没有可配的位置**：
 *
 *  - `@topos/cli` 的环境契约（`src/commands/config.ts`）只有端点三件套与沙箱档位，
 *    而 `@topos/core` 的 `RequestBuildOptions` 也没有任何"额外请求字段"的口子。
 *  - Claude Agent SDK 有 `effort`，但它是 SDK 自己的档位词，落到这个兼容端点上
 *    映射成什么并不确定。
 *
 * 于是把变量搬到**两条引擎共同的下游**：改请求体的同一个字段、用同一段代码。
 * 这样"两组之间只差推理预算"才是一句可验证的话，而不是两边各自调了个看起来
 * 差不多的旋钮。
 *
 * ## 它绝不做的事
 *
 * 不改路径、不改鉴权头、不改模型名、不缓冲响应（流式原样透传）。
 * 凭证只是被转发的字节，**不解析、不记录**。
 */
import http from 'node:http';

/** 两种方言用的是同一个字段名。实测两侧都认，因此不必分流。 */
const DISABLE_THINKING = { type: 'disabled' };

function rewrite(body, mode) {
  if (mode === 'default') {
    return body;
  }
  try {
    const parsed = JSON.parse(body);
    if (mode === 'no-thinking') {
      parsed.thinking = DISABLE_THINKING;
      delete parsed.reasoning_effort;
    }
    return JSON.stringify(parsed);
  } catch {
    // 不是 JSON 就原样放过：转发器的职责边界是"改一个字段"，不是"看懂所有请求"。
    return body;
  }
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function forwardHeaders(req, body) {
  const headers = { ...req.headers };
  delete headers.host;
  delete headers['content-length'];
  delete headers['accept-encoding'];
  if (body !== '') {
    headers['content-length'] = String(Buffer.byteLength(body));
  }
  return headers;
}

/**
 * 起一个转发器。
 *
 * 只监听回环地址：它转发的每一个请求都带着真凭证，绑到任何对外地址上都是
 * 把凭证摆在网络上。
 */
export function startProxy({ upstream, mode }) {
  const base = new URL(upstream);
  const server = http.createServer((req, res) => {
    void handle(req, res, base, mode);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        origin: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

async function handle(req, res, base, mode) {
  try {
    const raw = await readBody(req);
    const body = req.method === 'POST' ? rewrite(raw, mode) : raw;
    const target = new URL(req.url, base);
    const upstreamRes = await fetch(target, {
      method: req.method,
      headers: forwardHeaders(req, body),
      ...(body === '' ? {} : { body }),
    });
    res.writeHead(upstreamRes.status, headersOut(upstreamRes.headers));
    if (upstreamRes.body === null) {
      res.end();
      return;
    }
    for await (const chunk of upstreamRes.body) {
      res.write(chunk);
    }
    res.end();
  } catch (err) {
    // 转发器自己坏了必须让上游看见一个真错误：静默 200 会把一次链路故障
    // 伪装成一次"模型什么都没说"，而后者会被算成任务失败。
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: `eval 转发器故障：${err.message}` } }));
  }
}

function headersOut(headers) {
  const out = {};
  for (const [key, value] of headers.entries()) {
    if (key !== 'content-encoding' && key !== 'content-length' && key !== 'transfer-encoding') {
      out[key] = value;
    }
  }
  return out;
}
