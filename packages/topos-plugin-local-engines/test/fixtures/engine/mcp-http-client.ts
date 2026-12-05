/**
 * **工具桥用例的 HTTP 客户端**：Node 自带的 `http`，只连 `127.0.0.1`。请求形状取自真实 Codex
 * app-server 0.171.0 连本桥时的线上记录（`research/session-tools-interface.md`「Codex 传输」）：
 * 每条 JSON-RPC 消息一个 POST，令牌在 `authorization` 头里，应答是一份 JSON。
 */
import { request, type ClientRequest } from 'node:http';

export interface McpReply {
  readonly status: number;
  readonly text: string;
  readonly json: Record<string, unknown> | undefined;
}

export interface McpPostOptions {
  readonly token?: string | undefined;
  readonly headers?: Readonly<Record<string, string>>;
  readonly method?: string;
}

export interface McpPending {
  readonly reply: Promise<McpReply>;
  /** 掐断这次请求的连接（程序撤回一次调用时桥这边看到的样子）。 */
  destroy(): void;
}

function parsed(text: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/** 发一条消息；交回应答与掐断开关。 */
export function mcpSend(url: string, body: unknown, options: McpPostOptions = {}): McpPending {
  const payload = typeof body === 'string' ? body : JSON.stringify(body);
  let outgoing!: ClientRequest;
  const reply = new Promise<McpReply>((resolve, reject) => {
    outgoing = request(
      url,
      {
        method: options.method ?? 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'text/event-stream, application/json',
          ...(options.token === undefined ? {} : { authorization: `Bearer ${options.token}` }),
          ...options.headers,
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: response.statusCode ?? 0, text, json: parsed(text) });
        });
        response.on('error', reject);
      },
    );
    outgoing.on('error', reject);
    outgoing.end(payload);
  });
  return { reply, destroy: () => outgoing.destroy() };
}

export function mcpPost(url: string, body: unknown, options: McpPostOptions = {}) {
  return mcpSend(url, body, options).reply;
}

/** `tools/call` 的 `_meta`：真实程序带的那几格里本桥用到的三样。 */
export function callMeta(threadId: string, turnId: string, callId: string | undefined) {
  return {
    ...(callId === undefined ? {} : { callId }),
    threadId,
    'x-codex-turn-metadata': { thread_id: threadId, turn_id: turnId },
    progressToken: 1,
  };
}

export function toolCall(
  id: number,
  name: string,
  input: unknown,
  meta: Record<string, unknown>,
): Record<string, unknown> {
  return {
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: input, _meta: meta },
  };
}
