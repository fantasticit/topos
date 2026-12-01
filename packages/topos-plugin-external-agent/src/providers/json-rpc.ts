import type { DuplexProcess } from '../ports.js';
import { record } from './shared.js';

interface Pending {
  resolve(value: Record<string, unknown>): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Codex 的三类原生审批请求，按协议给出**拒绝**答复（形状取自探针 `probes/codex.mjs` 与录制
 * `codex-permissions-1796131783413.jsonl` 的 `decline`）。P3 之前本插件没有审批卡，越界一律拒；
 * 用协议里的拒绝而不是「不支持的方法」，程序才会按拒绝继续本轮，而不是把它当成通信错误。
 *
 * 方法名出自 `codex-schema/ServerRequest.json`:1399/1418/1475；`decision: 'decline'` 出自
 * `CommandExecutionRequestApprovalResponse.json`:57 与 `FileChangeRequestApprovalResponse.json`:18；
 * 扩权答复必填 `permissions`、`scope` 缺省 `turn`（`PermissionsRequestApprovalResponse.json`:233/236/249）。
 * 扩展服务征询（`ServerRequest.json`:1456）按 schema 回 `action: decline`
 * （`McpServerElicitationRequestResponse.json` 枚举 :5、必填 :20；拒绝时不带 `content`）。
 */
function declineOf(method: string): Record<string, unknown> | undefined {
  if (
    method === 'item/commandExecution/requestApproval' ||
    method === 'item/fileChange/requestApproval'
  ) {
    return { decision: 'decline' };
  }
  if (method === 'mcpServer/elicitation/request') {
    return { action: 'decline' };
  }
  return method === 'item/permissions/requestApproval'
    ? { permissions: {}, scope: 'turn' }
    : undefined;
}

/** 对一条服务端请求的答复；`undefined` 表示**不回复**（原生已自行结算，或进程已退役）。 */
export type ServerAnswer =
  | { readonly result: Record<string, unknown> }
  | { readonly error: { readonly code: number; readonly message: string } }
  | undefined;

/** JSON-RPC 请求标识可以是字符串或整数（`codex-schema/RequestId.json`）。 */
export type RequestId = string | number;

/** 服务端请求的处理器：常驻宿主按 thread 路由（`codex-host.ts`），缺省即 {@link protocolAnswer}。 */
export type ServerRequestHandler = (
  method: string,
  params: Record<string, unknown>,
  id: RequestId,
) => Promise<ServerAnswer>;

/**
 * P3 之前的协议答复：三类审批按协议拒绝，其余请求回「不支持的方法」。外部请求不得绕过任务级
 * 授权边界，也不得挂起等待无人处理的内部审批。
 */
export function protocolAnswer(method: string): ServerAnswer {
  const declined = declineOf(method);
  return declined === undefined
    ? { error: { code: -32601, message: '当前执行方式不支持交互请求。' } }
    : { result: declined };
}

export class JsonRpc {
  public child: DuplexProcess | undefined;
  private nextId = 0;
  private readonly pending = new Map<number, Pending>();
  public constructor(
    private readonly notify: (method: string, params: Record<string, unknown>) => void,
    private readonly serve?: ServerRequestHandler,
  ) {}

  public receive(raw: unknown): void {
    const value = record(raw);
    if (typeof value.method === 'string') {
      if (typeof value.id === 'string' || typeof value.id === 'number') {
        this.answer(value.id, value.method, record(value.params));
      } else {
        this.notify(value.method, record(value.params));
      }
      return;
    }
    const pending = typeof value.id === 'number' ? this.pending.get(value.id) : undefined;
    if (pending === undefined) {
      return;
    }
    this.pending.delete(value.id as number);
    clearTimeout(pending.timer);
    if (value.error !== undefined) {
      // 数字码另挂一格，调用方按码判断，不必从文案里猜。
      const rpcCode = record(value.error).code;
      pending.reject(
        Object.assign(new Error(JSON.stringify(value.error)), {
          ...(typeof rpcCode === 'number' ? { rpcCode } : {}),
        }),
      );
    } else {
      pending.resolve(record(value.result));
    }
  }

  public request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 30_000,
  ): Promise<Record<string, unknown>> {
    const child = this.child;
    if (child === undefined) {
      return Promise.reject(new Error('外部程序未启动。'));
    }
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        // `timedOut` 另挂一格：常驻宿主按它数「连续无响应」，不从文案里猜。
        reject(Object.assign(new Error(`外部程序响应超时：${method}`), { timedOut: true }));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      void child.write(`${JSON.stringify({ id, method, params })}\n`).catch((error: unknown) => {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      });
    });
  }

  /**
   * 没有处理器（每轮进程那条路）即刻按协议答复；有处理器（常驻宿主）时它交回 `undefined` 即不回复，
   * 抛错按协议答复兜底。
   */
  private answer(id: RequestId, method: string, params: Record<string, unknown>): void {
    const write = (answer: ServerAnswer): Promise<void> | undefined =>
      answer === undefined
        ? undefined
        : this.child?.write(`${JSON.stringify({ id, ...answer })}\n`);
    if (this.serve === undefined) {
      void write(protocolAnswer(method))?.catch(() => undefined);
      return;
    }
    void this.serve(method, params, id)
      .catch(() => protocolAnswer(method))
      .then(write)
      .catch(() => undefined);
  }

  public async notification(method: string): Promise<void> {
    await this.child?.write(`${JSON.stringify({ method })}\n`);
  }

  public close(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}
