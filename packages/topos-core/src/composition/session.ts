/**
 * 组合根 · 会话层。
 *
 * 持有**一次对话活着期间**的东西：会话日志、流 id、不可变的 cwd。
 * 判据：换一次对话就得换它，但一次对话里的每次运行**共用**它。
 *
 * 这一层不持有中止信号、不持有 span、不持有审批通道——那些一次运行一份。
 * 把它们挂到会话上，长会话会把每次运行的残渣一路带到结束。
 */
import { openSessionLog, type SessionLog } from '../session/log.js';
import { createSessionScope, type SessionScope } from '../scope/session.js';
import type { EventBus } from '../registry/events.js';
import type { StreamId } from '../store/types.js';

import { assertActive, createLifecycle } from './lifecycle.js';
import type { WorkspaceContext } from './workspace.js';

export interface SessionConfig {
  readonly sessionId: string;
  /** 会话工作目录，缺省为工作区根；必须落在边界之内，且**一经确定不可变**。 */
  readonly cwd?: string | undefined;
  /** 覆盖"会话 id 即流 id"的缺省映射：多租户分片前缀之类的部署约束用它。 */
  readonly streamId?: StreamId | undefined;
  /**
   * 会话域事件派发到哪条总线，缺省用进程级注册表的那条。
   *
   * 会话向上取用进程级服务是**正确方向**；反过来（进程持有各会话的总线）
   * 才是层级错配。
   */
  readonly events?: EventBus | undefined;
  /** 会话事实墙钟；生产使用系统时间，测试可注入确定值。 */
  readonly now?: (() => number) | undefined;
}

export interface SessionContext {
  readonly level: 'session';
  readonly workspace: WorkspaceContext;
  readonly sessionId: string;
  /** 含不可变 cwd 与会话目录布局。 */
  readonly scope: SessionScope;
  readonly log: SessionLog;
  readonly streamId: StreamId;
  readonly disposed: boolean;
  dispose(): void;
}

export function openSessionContext(
  parent: WorkspaceContext,
  config: SessionConfig,
): SessionContext {
  assertActive(parent, `打开会话 ${config.sessionId}`);
  const scope = createSessionScope({
    workspace: parent.scope,
    layout: parent.process.layout,
    sessionId: config.sessionId,
    cwd: config.cwd,
  });
  const log = openSessionLog({
    store: parent.events,
    sessionId: config.sessionId,
    ...(config.streamId === undefined ? {} : { streamId: config.streamId }),
    events: config.events ?? parent.process.registry.events,
    stampMissingAt: true,
    ...(config.now === undefined ? {} : { now: config.now }),
  });
  const life = createLifecycle({ level: 'session', parent });

  return Object.freeze({
    level: 'session',
    workspace: parent,
    sessionId: config.sessionId,
    scope,
    log,
    streamId: log.streamId,
    get disposed(): boolean {
      return life.disposed;
    },
    dispose: life.dispose,
  });
}
