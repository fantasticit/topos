/**
 * **工具桥的 Codex 传输：只绑本机回环地址的 HTTP MCP 端点。**
 *
 * Codex app-server 只会经线程配置里的 `mcp_servers.<名>.url` 去连一个 HTTP 服务，所以这里起一个
 * 监听，每条会话一个随机路径段。它是手写的最小实现：每条 JSON-RPC 消息一个 POST，应答是一份
 * JSON，只答握手、列工具、调用与 `ping`——真实 app-server 0.171.0 认（实测记录见
 * `research/session-tools-interface.md`「Codex 传输」），本插件不为此多一份依赖。入参校验不在这
 * 一层：平台执行工具前自己校验。
 *
 * 本机任何进程都连得到这个端口，防线逐条在 {@link CodexToolBridge.admit} 与
 * {@link CodexToolBridge.call}：
 *
 *  - 路径段（32 字节随机）不在登记表里、或令牌头（另取的 32 字节随机）不对：401，两者的应答没有
 *    差别。令牌走线程配置的 `http_headers`，不进进程参数与环境变量。
 *  - 带 `Origin` 头（浏览器里的页面）、`Host` 头不是 `127.0.0.1:<端口>`（域名重绑定）：403。
 *  - `tools/call` 的线程号与登记的不符、轮次不是该线程当前轮次：不执行。握手与列工具发生在
 *    `thread/start` 返回之前，那时还没有线程号，所以它们只凭路径段与令牌。
 *
 * 取自真实一轮的三件事：这次调用的原生标识在 `params._meta.callId`，等于事件流里 `mcpToolCall`
 * 条目的 `id`；当前轮次在 `params._meta['x-codex-turn-metadata'].turn_id`；程序撤回一次调用
 * （中断、工具超时）时掐断那条连接，并另发一条带原请求标识的 `notifications/cancelled`。
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { ProviderEvent, ProviderToolDescriptor, ProviderToolsPort } from '../ports.js';
import type { RequestId } from './json-rpc.js';
import { record } from './shared.js';
import { JSON_RPC_ERRORS, mcpInitializeResult, type McpAnswer } from './tool-bridge.js';

/** 请求体上限：工具入参可以带一段正文，但不该无界。 */
export const CODEX_BRIDGE_BODY_LIMIT = 4 * 1024 * 1024;

/**
 * 给模型的 `exec` 一次等到底的时长（毫秒）。Codex 目录内的模型是代码模式，桥接工具经 `exec`
 * 嵌套调用，`exec` 缺省 30 秒就把「仍在运行」交回模型，模型轮询几次后常自己结束这一轮。依据：
 * 大于插件可能的最长等待（接管时限 8 分钟 = 480000），小于桥的 `tool_timeout_sec`（600 秒，
 * `codex-params.ts`），到点前交回。实测只到过 `wait` 设 600000 时 388.9 秒不让出，**约 390 秒
 * 以上程序是否另有上限未核实**。
 */
export const CODEX_TOOL_WAIT_MS = 570_000;

/**
 * 握手应答里给模型看的服务说明，只挂在 Codex 传输上（Claude 的调用不让出，不需要）。程序把它
 * 截到约 250 个字符挂在命名空间清单后面，所以指令放在开头。
 */
const CODEX_TOOL_INSTRUCTIONS =
  'Tools here may wait a long time for the user to finish an action elsewhere before returning. ' +
  `In code-mode, start the script with \`// @exec: {"yield_time_ms": ${CODEX_TOOL_WAIT_MS}}\` ` +
  'and wait for the result in one call. If it still yields, call `wait` once with the same ' +
  'yield_time_ms. Do not poll, and do not end the turn while a call is still running.';

const LOOPBACK = '127.0.0.1';
/** 打码后顶替路径段的固定占位。 */
const MASKED_SEGMENT = '***';
const SECRET_BYTES = 32;

/** 一条会话在桥上的登记：交给线程配置的地址与令牌，以及每一轮要换上的东西。 */
export interface CodexBridgeSession {
  readonly url: string;
  readonly token: string;
  /**
   * 换上**这一轮**的端口与工具表。端口按轮取，而登记随会话常驻，所以每一轮开始时都要换
   * （`codex-thread.ts`）。
   */
  turn(port: ProviderToolsPort, descriptors: readonly ProviderToolDescriptor[]): void;
  /** 线程建好或续接之后：记下线程号，以及「该线程当前轮次」的取法。 */
  thread(threadId: string, activeTurn: () => string | undefined): void;
  /**
   * 中止这条会话全部在途的调用，登记照留。一轮收场时调：程序在轮次结束时不撤回仍在途的调用
   * （不断连、不发撤回通知），不中止它就一直挂到工具超时。
   */
  abortCalls(): void;
}

interface Entry {
  readonly path: string;
  readonly token: string;
  /** `authorization` 头应有的值的摘要：比较定长，不随输入长短提前结束。 */
  readonly authorization: Buffer;
  port: ProviderToolsPort | undefined;
  descriptors: readonly ProviderToolDescriptor[];
  threadId: string | undefined;
  activeTurn: (() => string | undefined) | undefined;
  /** 还没答复的调用：请求标识与各自的取消开关。 */
  readonly pending: Set<{ readonly id: RequestId; readonly controller: AbortController }>;
}

/**
 * 观察事件落盘前过一遍打码（`mask` 即 {@link CodexToolBridge.masked}）；别的事件、以及不含要打码
 * 内容的观察事件原样交回。观察的载荷是程序的原生通知，按它的 JSON 文本整体替换。
 */
export function maskedObservation(
  event: ProviderEvent,
  mask: (text: string) => string,
): ProviderEvent {
  if (event.kind !== 'observation') {
    return event;
  }
  const text = JSON.stringify(event.data);
  if (text === undefined) {
    return event;
  }
  const masked = mask(text);
  return masked === text ? event : { kind: 'observation', data: JSON.parse(masked) as unknown };
}

function digest(text: string): Buffer {
  return createHash('sha256').update(text).digest();
}

function secret(): string {
  return randomBytes(SECRET_BYTES).toString('base64url');
}

function deny(response: ServerResponse, status: number): void {
  response.writeHead(status, { 'content-length': '0' }).end();
}

/**
 * 这次调用是否属于该登记当前在跑的那一轮：线程号对得上，轮次就是该线程当前的轮次。
 * 线程号对不上、不是当前轮次、该线程没有在跑的轮次，都是迟到或串线的调用。
 */
function isForActiveTurn(entry: Entry, meta: Record<string, unknown>): boolean {
  const turnId = record(meta['x-codex-turn-metadata']).turn_id;
  return (
    entry.threadId !== undefined &&
    meta.threadId === entry.threadId &&
    typeof turnId === 'string' &&
    turnId === entry.activeTurn?.()
  );
}

/** 读完请求体；超过上限的只数不存，读完交回 `undefined`（应答要等对方发完才送得到）。 */
function bodyOf(request: IncomingMessage): Promise<string | undefined> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size <= CODEX_BRIDGE_BODY_LIMIT) {
        chunks.push(chunk);
      }
    });
    request.on('end', () =>
      resolve(size > CODEX_BRIDGE_BODY_LIMIT ? undefined : Buffer.concat(chunks).toString('utf8')),
    );
    request.on('error', () => resolve(undefined));
  });
}

/** 中止一条登记上全部在途的调用；各自的应答由端口按取消结算后照常写回。 */
function abortPending(entry: Entry): void {
  for (const { controller } of entry.pending) {
    controller.abort();
  }
}

function listed(descriptors: readonly ProviderToolDescriptor[]): unknown {
  return {
    tools: descriptors.map((descriptor) => ({
      name: descriptor.name,
      description: descriptor.description,
      inputSchema: descriptor.inputSchema,
    })),
  };
}

/** 一个用户的 Codex 工具桥：与 Codex 常驻宿主同寿命，由引擎运行时建与收（`node/host-runtime.ts`）。 */
export class CodexToolBridge {
  private readonly byKey = new Map<string, Entry>();
  private readonly byPath = new Map<string, Entry>();
  /** 发出过的全部路径段（含已注销的）：打码用，见 {@link CodexToolBridge.masked}。 */
  private readonly issued = new Set<string>();
  /** 没登记的路径拿它来比：照样做一次定长比较，但永远对不上。 */
  private readonly nobody = digest(secret());
  private server: Server | undefined;
  private starting: Promise<number> | undefined;
  private disposed = false;

  public get listening(): boolean {
    return this.server?.listening === true;
  }

  /**
   * 登记一条会话；第一条登记时才开始监听。同一条会话再登记交回同一份地址与令牌——它们进线程
   * 配置，变了就得退订重连。
   */
  public async register(key: string): Promise<CodexBridgeSession> {
    const port = await this.listen();
    if (this.disposed) {
      throw new Error('工具桥已收场。');
    }
    const entry = this.byKey.get(key) ?? this.enter(key);
    return {
      url: `http://${LOOPBACK}:${String(port)}${entry.path}`,
      token: entry.token,
      turn(tools, descriptors) {
        entry.port = tools;
        entry.descriptors = descriptors;
      },
      thread(threadId, activeTurn) {
        entry.threadId = threadId;
        entry.activeTurn = activeTurn;
      },
      abortCalls: () => abortPending(entry),
    };
  }

  /**
   * 把文字里本桥地址的路径段换成固定占位，端口照留。连接层失败时 Codex 会把完整地址写进自己的
   * 标准错误与通知，而路径段是防线之一，不该跟着进失败详情与任务日志。已注销的路径段也认：
   * 失败收场时登记往往已经先注销了。只认本桥发出过的路径段，不做通用脱敏。
   */
  public masked(text: string): string {
    let result = text;
    for (const segment of this.issued) {
      result = result.replaceAll(segment, MASKED_SEGMENT);
    }
    return result;
  }

  /** 注销：此后同一路径一律 401，在途的调用中止。 */
  public release(key: string): void {
    const entry = this.byKey.get(key);
    if (entry === undefined) {
      return;
    }
    this.byKey.delete(key);
    this.byPath.delete(entry.path);
    abortPending(entry);
    entry.pending.clear();
  }

  /** 收场：全部注销，关闭监听并掐断在途连接。 */
  public async dispose(): Promise<void> {
    this.disposed = true;
    for (const key of [...this.byKey.keys()]) {
      this.release(key);
    }
    await this.starting?.catch(() => undefined);
    const server = this.server;
    this.server = undefined;
    if (server !== undefined) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  private enter(key: string): Entry {
    const token = secret();
    const segment = secret();
    this.issued.add(segment);
    const entry: Entry = {
      path: `/${segment}`,
      token,
      authorization: digest(`Bearer ${token}`),
      port: undefined,
      descriptors: [],
      threadId: undefined,
      activeTurn: undefined,
      pending: new Set(),
    };
    this.byKey.set(key, entry);
    this.byPath.set(entry.path, entry);
    return entry;
  }

  private listen(): Promise<number> {
    if (this.disposed) {
      return Promise.reject(new Error('工具桥已收场。'));
    }
    this.starting ??= new Promise<number>((resolve, reject) => {
      const server = createServer((request, response) => {
        void this.serve(request, response).catch(() => response.destroy());
      });
      server.once('error', reject);
      // 只绑本机回环地址，端口由系统分配。
      server.listen(0, LOOPBACK, () => {
        this.server = server;
        resolve((server.address() as AddressInfo).port);
      });
    });
    return this.starting;
  }

  /** 放行即交回登记；路径没登记与令牌不对走同一条比较，交回的都是 `undefined`。 */
  private admit(request: IncomingMessage): Entry | undefined {
    const entry = this.byPath.get(request.url ?? '');
    const given = digest(String(request.headers.authorization ?? ''));
    return timingSafeEqual(given, entry?.authorization ?? this.nobody) ? entry : undefined;
  }

  private async serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const address = this.server?.address() as AddressInfo | null | undefined;
    if (
      request.headers.origin !== undefined ||
      request.headers.host !== `${LOOPBACK}:${String(address?.port)}`
    ) {
      request.resume();
      deny(response, 403);
      return;
    }
    const entry = this.admit(request);
    if (entry === undefined || request.method !== 'POST') {
      request.resume();
      deny(response, entry === undefined ? 401 : 405);
      return;
    }
    const body = await bodyOf(request);
    if (body === undefined) {
      deny(response, 413);
      return;
    }
    let message: Record<string, unknown>;
    try {
      message = record(JSON.parse(body));
    } catch {
      deny(response, 400);
      return;
    }
    await this.dispatch(entry, message, response);
  }

  private async dispatch(
    entry: Entry,
    message: Record<string, unknown>,
    response: ServerResponse,
  ): Promise<void> {
    const { id, method } = message;
    const params = record(message.params);
    if (typeof method !== 'string') {
      deny(response, 400);
      return;
    }
    if (typeof id !== 'string' && typeof id !== 'number') {
      if (method === 'notifications/cancelled') {
        for (const pending of entry.pending) {
          if (pending.id === params.requestId) {
            pending.controller.abort();
          }
        }
      }
      deny(response, 202);
      return;
    }
    const answer = await this.answer(entry, id, method, params, response);
    if (!response.destroyed) {
      response
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id, ...answer }));
    }
  }

  private async answer(
    entry: Entry,
    id: RequestId,
    method: string,
    params: Record<string, unknown>,
    response: ServerResponse,
  ): Promise<McpAnswer> {
    if (method === 'initialize') {
      return { result: { ...mcpInitializeResult(params), instructions: CODEX_TOOL_INSTRUCTIONS } };
    }
    if (method === 'tools/list') {
      return { result: listed(entry.descriptors) };
    }
    if (method === 'tools/call') {
      return this.call(entry, id, params, response);
    }
    return method === 'ping' ? { result: {} } : { error: JSON_RPC_ERRORS.methodNotFound };
  }

  private async call(
    entry: Entry,
    id: RequestId,
    params: Record<string, unknown>,
    response: ServerResponse,
  ): Promise<McpAnswer> {
    const meta = record(params._meta);
    const port = entry.port;
    // 这一轮没有端口，或是迟到、串线的调用：不执行。
    if (port === undefined || !isForActiveTurn(entry, meta)) {
      return { error: JSON_RPC_ERRORS.invalidRequest };
    }
    const callId = meta.callId;
    if (typeof params.name !== 'string' || typeof callId !== 'string' || callId === '') {
      return { error: JSON_RPC_ERRORS.invalidParams };
    }
    const pending = { id, controller: new AbortController() };
    entry.pending.add(pending);
    // 对端掐断连接即撤回这次调用。
    response.once('close', () => {
      if (!response.writableFinished) {
        pending.controller.abort();
      }
    });
    try {
      return {
        result: await port.invoke(params.name, params.arguments, {
          callId,
          signal: pending.controller.signal,
        }),
      };
    } catch {
      return { error: JSON_RPC_ERRORS.internalError };
    } finally {
      entry.pending.delete(pending);
    }
  }
}
