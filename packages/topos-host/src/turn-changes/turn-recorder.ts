/**
 * **按轮捕获改前快照的唯一入口**（U07 本轮改动）。
 *
 * 平台在派发边界统一捕获，执行方是谁它不认识，只分两种：
 *
 *  - `observed`：写入走平台的工作区文件端口（平台自己的循环与它派生的运行）。写前观察者
 *    逐文件留下改前内容，精确到每一次写入。
 *  - `snapshot`：写入不经平台端口（按轮认领的执行方）。轮首、轮末给工作区拍版本库快照比对；
 *    不是版本库时只记文件清单，知道改没改、留不下改前内容。
 *
 * 同一工作区里同时开着的几轮互相登记：轮末时有别的轮在这段时间里也改过文件（或它的写入
 * 平台看不见），这一轮就标「并发」——改前改后可能混进了别人的改动，撤销不再安全。
 */
import { realpath } from 'node:fs/promises';

import type { WorkspaceContext, WorkspaceWriteObserver } from '@topos/core';

import type { ToposHost } from '../host.js';
import { GitCapture } from './git-capture.js';
import { ManifestCapture } from './manifest-capture.js';
import { NO_CHANGES, ObservedCapture, type CapturedTurn } from './observed-capture.js';
import { saveTurnChange } from './store.js';

export type TurnCaptureMode = 'observed' | 'snapshot';

export interface TurnChangesHandle {
  /** `observed` 档交给工具面的写前观察者。 */
  readonly observer: WorkspaceWriteObserver | undefined;
  /** 收这一轮：比对、落盘。自己不抛——快照失败不该让一轮运行收不了场。 */
  finish(): Promise<void>;
  /** 这一轮没起来：丢掉快照，什么都不记。 */
  discard(): Promise<void>;
}

interface ActiveTurn {
  readonly root: string;
  /** 写入平台看不见（快照档）：同一工作区里与它同时开着的轮一律算并发。 */
  readonly opaque: boolean;
  wrote(): boolean;
  readonly overlaps: Set<ActiveTurn>;
}

interface Capture {
  readonly observer: WorkspaceWriteObserver | undefined;
  readonly opaque: boolean;
  wrote(): boolean;
  finish(): Promise<CapturedTurn>;
  discard(): Promise<void>;
}

const activeTurns = new WeakMap<ToposHost, Set<ActiveTurn>>();

function activeOf(host: ToposHost): Set<ActiveTurn> {
  let set = activeTurns.get(host);
  if (set === undefined) {
    set = new Set();
    activeTurns.set(host, set);
  }
  return set;
}

function gitEnvOf(host: ToposHost): Readonly<Record<string, string | undefined>> {
  return { ...process.env, ...host.env };
}

async function captureFor(host: ToposHost, root: string, mode: TurnCaptureMode): Promise<Capture> {
  if (mode === 'observed') {
    const observed = new ObservedCapture(root);
    return {
      observer: observed.observer,
      opaque: false,
      wrote: () => observed.wrote,
      finish: () => observed.finish(),
      discard: () => Promise.resolve(),
    };
  }
  const repository = await GitCapture.start(root, gitEnvOf(host));
  const fallback = repository === undefined ? await ManifestCapture.begin(root) : undefined;
  return {
    observer: undefined,
    opaque: true,
    wrote: () => true,
    finish: () => (repository ?? fallback)?.finish() ?? Promise.resolve(NO_CHANGES),
    discard: () => repository?.discard() ?? Promise.resolve(),
  };
}

function register(host: ToposHost, turn: ActiveTurn): () => void {
  const active = activeOf(host);
  for (const other of active) {
    if (other.root === turn.root) {
      other.overlaps.add(turn);
      turn.overlaps.add(other);
    }
  }
  active.add(turn);
  return () => {
    active.delete(turn);
  };
}

export async function beginTurnChanges(
  host: ToposHost,
  input: {
    readonly workspace: WorkspaceContext;
    readonly sessionId: string;
    readonly runId: string;
    readonly mode: TurnCaptureMode;
  },
): Promise<TurnChangesHandle> {
  const root = await realpath(input.workspace.scope.root).catch(() => input.workspace.scope.root);
  const capture = await captureFor(host, root, input.mode);
  const turn: ActiveTurn = {
    root,
    opaque: capture.opaque,
    wrote: () => capture.wrote(),
    overlaps: new Set(),
  };
  const unregister = register(host, turn);
  let closed = false;
  return {
    observer: capture.observer,
    async finish() {
      if (closed) {
        return;
      }
      closed = true;
      try {
        const result = await capture.finish();
        unregister();
        if (!result.changed) {
          return;
        }
        const concurrent = [...turn.overlaps].some((other) => other.opaque || other.wrote());
        await saveTurnChange(input.workspace, input.sessionId, {
          runId: input.runId,
          at: Date.now(),
          fileCount: result.files.length,
          complete: result.complete,
          concurrent,
          state: 'applied',
          files: result.files,
        });
      } catch {
        // 快照落不了盘：这一轮照常收场，只是没有改动卡。
      } finally {
        unregister();
      }
    },
    async discard() {
      if (closed) {
        return;
      }
      closed = true;
      unregister();
      await capture.discard().catch(() => undefined);
    },
  };
}
