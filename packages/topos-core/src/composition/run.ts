/**
 * 组合根 · 运行层。
 *
 * 持有**一次任务活着期间**的东西：中止信号与遥测上下文。它是四层里最短命的一层，
 * 也是最容易被写成泄漏源的一层——只要有谁把它存进上层的集合里，一个跑几小时的
 * 会话就会攒下几千个已结束的运行。所以会话层里没有任何字段指向它：
 * **谁开的谁关**，忘了关也只是被垃圾回收，不会挂在会话上。
 *
 * `runId` 由调用方给（协议帧里本来就有一个），本层不生成：生成随机 id 要
 * `node:crypto`，而组合根不碰宿主能力。
 */
import { CompositionError } from './errors.js';
import { assertActive, createLifecycle } from './lifecycle.js';
import type { SessionContext } from './session.js';

/** span 与日志共用的关联键（design §13：两者以 runId 关联）。 */
export interface RunTelemetry {
  readonly runId: string;
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly userId: string;
}

export interface RunConfig {
  readonly runId: string;
  /** 宿主侧的取消信号（HTTP 断连、用户点停止）；中止会原样传导到本次运行。 */
  readonly signal?: AbortSignal | undefined;
  /** 时钟注入，缺省 `Date.now`。 */
  readonly now?: (() => number) | undefined;
}

export interface RunContext {
  readonly level: 'run';
  readonly session: SessionContext;
  readonly runId: string;
  /** epoch 毫秒。 */
  readonly startedAt: number;
  readonly signal: AbortSignal;
  readonly telemetry: RunTelemetry;
  /** 显式取消。原因原样传给信号，等待方据此分辨"被取消"与"失败了"。 */
  abort(reason?: unknown): void;
  readonly disposed: boolean;
  /** 关闭本次运行：**一定会中止信号**，免得清理路径上留下永远等待的 awaiter。 */
  dispose(): void;
}

function assertRunId(runId: string): string {
  if (typeof runId !== 'string' || runId.trim() === '') {
    throw new CompositionError('INVALID_RUN_ID', `运行 id 不能为空：${JSON.stringify(runId)}`);
  }
  return runId;
}

export function beginRun(parent: SessionContext, config: RunConfig): RunContext {
  assertActive(parent, `开始运行 ${config.runId}`);
  const runId = assertRunId(config.runId);
  const controller = new AbortController();

  // 宿主信号 → 本次运行是**单向**转发，且随本层一起摘掉监听。
  // 反方向（本次运行去中止宿主）不做：那不是本层的权限。
  const outer = config.signal;
  const forward = (): void => controller.abort(outer?.reason);
  if (outer !== undefined) {
    if (outer.aborted) {
      forward();
    } else {
      outer.addEventListener('abort', forward, { once: true });
    }
  }

  const life = createLifecycle({
    level: 'run',
    parent,
    teardown: () => {
      outer?.removeEventListener('abort', forward);
      controller.abort(new CompositionError('CONTEXT_DISPOSED', `运行 ${runId} 已关闭。`));
    },
  });

  return Object.freeze({
    level: 'run',
    session: parent,
    runId,
    startedAt: (config.now ?? Date.now)(),
    signal: controller.signal,
    telemetry: Object.freeze({
      runId,
      sessionId: parent.sessionId,
      workspaceId: parent.workspace.workspaceId,
      userId: parent.workspace.userId,
    }),
    abort: (reason?: unknown) => {
      controller.abort(reason);
    },
    get disposed(): boolean {
      return life.disposed;
    },
    dispose: life.dispose,
  });
}
