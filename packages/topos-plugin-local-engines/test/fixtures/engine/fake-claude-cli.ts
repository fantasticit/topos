/**
 * **线协议层的假 Claude Code：让真实的 Claude Agent SDK 跑在假进程上。**
 *
 * SDK 经本插件的同步启动桥（`providers/claude-spawn.ts`）调到这里的 `launch`；进程读 SDK 写进
 * stdin 的 stream-json 行：控制请求按 `subtype` 应答（`control_response`，形状见 SDK `sdk.d.ts`
 * 的 `ControlResponse`），用户输入交给用例脚本回放消息。消息本身来自脱敏录制的还原
 * （`recording.ts`）或用例构造，不含任何原始 CLI 输出。
 */
import type { DuplexProcess, ProcessExit, ProcessLaunch, ProcessSupervisor } from '@/ports.js';

export interface FakeCliProcess {
  readonly launch: ProcessLaunch;
  /** SDK 写进来的用户输入（`type: 'user'`），按到达顺序。 */
  readonly userMessages: Record<string, unknown>[];
  /** SDK 发来的控制请求体（`request`），按到达顺序。 */
  readonly controls: Record<string, unknown>[];
  readonly exited: boolean;
  readonly stops: number;
  send(message: unknown): void;
  /**
   * 程序向 SDK 发一条控制请求（例如 `can_use_tool`，形状见 SDK `sdk.d.ts` 的
   * `SDKControlPermissionRequest`），等 SDK 的 `control_response` 交回其 `response` 体。
   */
  request(requestId: string, request: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** 程序撤回自己发出的一条控制请求（`control_cancel_request`）；SDK 据此中止回调的 signal。 */
  cancel(requestId: string): void;
  /** 模拟进程意外退出。 */
  crash(code?: number): void;
}

export type ControlAnswer = { readonly ok: unknown } | { readonly error: string };

export interface FakeCliScript {
  onUser?(process: FakeCliProcess, message: Record<string, unknown>): void;
  /** 缺省（返回 `undefined`）按 subtype 给最小成功应答。 */
  onControl?(process: FakeCliProcess, request: Record<string, unknown>): ControlAnswer | undefined;
  /** 设了就让每次启动都以它失败（模拟平台拒绝）。 */
  readonly launchError?: unknown;
}

const INITIALIZE = {
  commands: [],
  agents: [],
  models: [],
  account: {},
  output_style: 'default',
  available_output_styles: ['default'],
};

export function fakeClaudeCli(script: FakeCliScript = {}): ProcessSupervisor & {
  readonly launches: ProcessLaunch[];
  readonly processes: FakeCliProcess[];
} {
  const launches: ProcessLaunch[] = [];
  const processes: FakeCliProcess[] = [];
  return {
    launches,
    processes,
    async launch(launch: ProcessLaunch): Promise<DuplexProcess> {
      launches.push(launch);
      if (script.launchError !== undefined) {
        throw script.launchError;
      }
      let finish!: (exit: ProcessExit) => void;
      const exited = new Promise<ProcessExit>((resolve) => {
        finish = resolve;
      });
      let buffer = '';
      const state = { exited: false, stops: 0 };
      const asked = new Map<string, (response: Record<string, unknown>) => void>();
      const end = (exit: ProcessExit): void => {
        if (!state.exited) {
          state.exited = true;
          finish(exit);
        }
      };
      const process: FakeCliProcess = {
        launch,
        userMessages: [],
        controls: [],
        get exited() {
          return state.exited;
        },
        get stops() {
          return state.stops;
        },
        send(message) {
          if (!state.exited) {
            launch.stdout(new TextEncoder().encode(`${JSON.stringify(message)}\n`));
          }
        },
        request(requestId, request) {
          const answered = new Promise<Record<string, unknown>>((resolve) => {
            asked.set(requestId, resolve);
          });
          process.send({ type: 'control_request', request_id: requestId, request });
          return answered;
        },
        cancel(requestId) {
          process.send({ type: 'control_cancel_request', request_id: requestId });
        },
        crash(code = 1) {
          end({ code });
        },
      };
      processes.push(process);
      const receive = (line: string): void => {
        const message = JSON.parse(line) as Record<string, unknown>;
        if (message.type === 'control_response') {
          const response = message.response as Record<string, unknown>;
          asked.get(String(response.request_id))?.(response);
          asked.delete(String(response.request_id));
        } else if (message.type === 'control_request') {
          const request = message.request as Record<string, unknown>;
          process.controls.push(request);
          const answer = script.onControl?.(process, request) ?? {
            ok: request.subtype === 'initialize' ? INITIALIZE : {},
          };
          process.send({
            type: 'control_response',
            response:
              'error' in answer
                ? { subtype: 'error', request_id: message.request_id, error: answer.error }
                : { subtype: 'success', request_id: message.request_id, response: answer.ok },
          });
        } else if (message.type === 'user') {
          process.userMessages.push(message);
          script.onUser?.(process, message);
        }
      };
      return {
        exited,
        async write(data) {
          if (state.exited) {
            throw new Error('进程已退出。');
          }
          buffer += data;
          let at = buffer.indexOf('\n');
          while (at >= 0) {
            const line = buffer.slice(0, at);
            buffer = buffer.slice(at + 1);
            if (line.trim() !== '') {
              receive(line);
            }
            at = buffer.indexOf('\n');
          }
        },
        end() {
          end({ code: 0 });
        },
        async stop() {
          state.stops += 1;
          end({ code: null, signal: 'SIGTERM' });
        },
      };
    },
    async dispose() {},
  };
}

/** 一轮只回一句话就结束的最小脚本。 */
export function replyTurn(process: FakeCliProcess, sessionId: string, text: string): void {
  const id = `msg-${process.userMessages.length}`;
  process.send({
    type: 'assistant',
    message: { id, role: 'assistant', content: [{ type: 'text', text }] },
    parent_tool_use_id: null,
    session_id: sessionId,
  });
  process.send(resultMessage(sessionId, 'success'));
}

export function resultMessage(
  sessionId: string,
  subtype: 'success' | 'error_during_execution',
): Record<string, unknown> {
  return {
    type: 'result',
    subtype,
    is_error: subtype !== 'success',
    result: '',
    duration_ms: 1,
    duration_api_ms: 1,
    num_turns: 1,
    total_cost_usd: 0,
    usage: { input_tokens: 1, output_tokens: 1 },
    session_id: sessionId,
    // SDK `SDKResultError` 必带 `errors`（SDK 读终态时对它取 `map`）。
    ...(subtype === 'success' ? {} : { errors: [] }),
  };
}

/** SDK 的参数形如 `--flag value` 或 `--flag=value`，两种都认。 */
export function flagValue(args: readonly string[], flag: string): string | undefined {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (arg === flag) {
      return args[index + 1];
    }
    if (arg.startsWith(`${flag}=`)) {
      return arg.slice(flag.length + 1);
    }
  }
  return undefined;
}
