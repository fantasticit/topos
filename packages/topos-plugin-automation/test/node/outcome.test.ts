/**
 * 运行**结局**的回写：跑完之后那条记录到底写的是成了还是没成。
 *
 * 在这之前 `succeeded` 这一档在生产路径上零写入者——运行记录最多停在"已提交"，
 * 于是「运行记录」那一页永远只显示"已交付"：一条连着一周每次都失败的任务，
 * 与一条每次都成功的任务，在界面上长得一模一样。
 *
 * 本文件用真 store（结局要真的落进只追加的审计流），信封那一头用假的——
 * 要判的是"收到哪个信封写哪条记录"，起一整条真运行只会把判据埋进噪音里。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import type { PluginAgentEnvelope } from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';

import type { AutomationTask } from '@/index.js';
import { automationStoreFor } from '@/node/host-state.js';
import type { AutomationStore } from '@/node/index.js';
import { startRunOutcomeWatcher } from '@/node/outcome.js';

const T0 = Date.UTC(2026, 5, 1, 12, 0, 0);
const WINDOW_KEY = `sched.v1:daily:${T0}`;
const SESSION = 'auto-daily-1';

interface Owner {
  readonly process: ProcessContext;
  readonly userId: string;
}

async function withOwner(run: (owner: Owner) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-outcome-'));
  const process = createProcessContext({ home: dir, homedir: dir });
  try {
    await run({ process, userId: 'local' });
  } finally {
    process.dispose();
    await rm(dir, { recursive: true, force: true });
  }
}

function taskOf(overrides: Partial<AutomationTask> = {}): AutomationTask {
  return {
    taskId: 'daily',
    name: '每日汇总',
    enabled: true,
    workspaceId: 'w1',
    prompt: '汇总昨天的进展',
    approvedMode: 'read-only',
    networkRead: false,
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'interval', every: 5, unit: 'minutes', anchorEpochMs: T0 },
    ...overrides,
  };
}

/** 一条手动推信封的假通道。**同步派发**，与 `emitStatus` 一致。 */
function rigOn(
  store: AutomationStore,
  options: { readonly now?: () => number; readonly ttlMs?: number } = {},
) {
  const listeners = new Set<(envelope: PluginAgentEnvelope) => void>();
  const errors: unknown[] = [];
  const watcher = startRunOutcomeWatcher({
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    store,
    onError: (error) => errors.push(error),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.ttlMs === undefined ? {} : { ttlMs: options.ttlMs }),
  });
  return {
    watcher,
    errors,
    listeners,
    emit: (phase: string, reason?: string, sessionId: string = SESSION) => {
      const envelope = {
        type: 'status',
        sessionId,
        phase,
        ...(reason === undefined ? {} : { reason }),
      } as PluginAgentEnvelope;
      for (const listener of [...listeners]) {
        listener(envelope);
      }
    },
  };
}

/** 轮询 tick，不是固定墙钟 sleep：判据是记录真的落盘了。 */
async function until(predicate: () => Promise<boolean>, budgetMs = 5_000): Promise<void> {
  const deadline = Date.now() + budgetMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) {
      throw new Error('等待超时：条件始终没有成立');
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}

describe('跑完之后记结局', () => {
  it('跑起来又回到空闲、没有失败原因 → 记成已完成', async () => {
    await withOwner(async (host) => {
      const store = automationStoreFor(host);
      const rig = rigOn(store);
      rig.watcher.expect(SESSION, taskOf(), WINDOW_KEY);

      rig.emit('running');
      rig.emit('idle');

      await until(async () => (await store.listRuns('daily')).length > 0);
      const runs = await store.listRuns('daily');
      expect(runs.map((one) => one.status)).toEqual(['succeeded']);
      expect(runs[0]?.windowKey).toBe(WINDOW_KEY);
    });
  });

  it('带着失败原因回到空闲 → 记成失败，且把那句原因带上', async () => {
    await withOwner(async (host) => {
      const store = automationStoreFor(host);
      const rig = rigOn(store);
      rig.watcher.expect(SESSION, taskOf(), WINDOW_KEY);

      rig.emit('running');
      rig.emit('idle', '模型端点连接已断开');

      await until(async () => (await store.listRuns('daily')).length > 0);
      const runs = await store.listRuns('daily');
      expect(runs.map((one) => one.status)).toEqual(['failed']);
      // 原因原样带上：这一层不认识失败的成因，自己编一句概括会把唯一说得清的话丢掉。
      expect(runs[0]?.detail).toContain('模型端点连接已断开');
    });
  });

  /**
   * **`createSession()` 自己会先发一条 `idle`**（`host.ts` 里那句），它排在提交之前。
   *
   * 不设"必须先见到 `running`"这道闸的话，每一次交付都会在真正跑起来之前就被记成
   * "已完成"——一条永远不会失败、也永远不反映真相的记录。
   */
  it('**没跑起来就先来的那条空闲不算结局**', async () => {
    await withOwner(async (host) => {
      const store = automationStoreFor(host);
      const rig = rigOn(store);
      rig.watcher.expect(SESSION, taskOf(), WINDOW_KEY);

      // 这一条来自 `createSession`，不是结局。
      rig.emit('idle');

      expect(await store.listRuns('daily')).toEqual([]);
      expect(rig.watcher.pending).toBe(1);

      // 真跑起来再结束，这一次才算。
      rig.emit('running');
      rig.emit('idle');
      await until(async () => (await store.listRuns('daily')).length > 0);
      expect((await store.listRuns('daily')).map((one) => one.status)).toEqual(['succeeded']);
    });
  });

  it('等人答话不是结局——既没成也没败', async () => {
    await withOwner(async (host) => {
      const store = automationStoreFor(host);
      const rig = rigOn(store);
      rig.watcher.expect(SESSION, taskOf(), WINDOW_KEY);

      rig.emit('running');
      rig.emit('needs-input');

      expect(await store.listRuns('daily')).toEqual([]);
      expect(rig.watcher.pending).toBe(1);
    });
  });

  it('一个窗口只记一条结局，结局写完就不再占地方', async () => {
    await withOwner(async (host) => {
      const store = automationStoreFor(host);
      const rig = rigOn(store);
      rig.watcher.expect(SESSION, taskOf(), WINDOW_KEY);

      rig.emit('running');
      rig.emit('idle');
      await until(async () => (await store.listRuns('daily')).length > 0);
      // 同一条会话后来又被别的东西推了一轮相位，不该再记一条。
      rig.emit('running');
      rig.emit('idle');

      expect(rig.watcher.pending).toBe(0);
      expect(await store.listRuns('daily')).toHaveLength(1);
    });
  });

  /**
   * `error` 相位是**另一条**通往结局的路（`emitStatus(sessionId, 'error', …)`）。
   * 不认它的话，以这一档收场的运行会永远停在"已提交"——而那正是最该被看见的一类。
   */
  it('以错误相位收场同样记成失败', async () => {
    await withOwner(async (host) => {
      const store = automationStoreFor(host);
      const rig = rigOn(store);
      rig.watcher.expect(SESSION, taskOf(), WINDOW_KEY);

      rig.emit('running');
      rig.emit('error', '沙箱后端不可用');

      await until(async () => (await store.listRuns('daily')).length > 0);
      const runs = await store.listRuns('daily');
      expect(runs.map((one) => one.status)).toEqual(['failed']);
      expect(runs[0]?.detail).toContain('沙箱后端不可用');
    });
  });

  it('错误相位没带原因时也说得出一句话，不留一条空记录', async () => {
    await withOwner(async (host) => {
      const store = automationStoreFor(host);
      const rig = rigOn(store);
      rig.watcher.expect(SESSION, taskOf(), WINDOW_KEY);

      rig.emit('running');
      rig.emit('error');

      await until(async () => (await store.listRuns('daily')).length > 0);
      const runs = await store.listRuns('daily');
      expect(runs.map((one) => one.status)).toEqual(['failed']);
      // 兜底那句要说得出"没跑完"，不能是一条空说明——界面上那一行就靠它。
      expect(runs[0]?.detail).toContain('未能完成');
    });
  });

  it('落盘失败时报出来，不把异常抛进信封派发那条路', async () => {
    await withOwner(async (host) => {
      const store = automationStoreFor(host);
      const broken = {
        ...store,
        appendRun: async () => {
          throw new Error('盘满了');
        },
      };
      const rig = rigOn(broken as AutomationStore);
      rig.watcher.expect(SESSION, taskOf(), WINDOW_KEY);

      rig.emit('running');
      // 派发是同步的：这里抛出去会顺着 `emitStatus` 一路炸穿宿主。
      expect(() => rig.emit('idle')).not.toThrow();

      await until(async () => rig.errors.length > 0);
      expect(rig.errors).toHaveLength(1);
    });
  });

  it('不盯的那些一条记录都不写', async () => {
    await withOwner(async (host) => {
      const store = automationStoreFor(host);
      const rig = rigOn(store);
      rig.watcher.expect(SESSION, taskOf(), WINDOW_KEY);
      rig.watcher.forget(SESSION);

      rig.emit('running');
      rig.emit('idle');

      expect(await store.listRuns('daily')).toEqual([]);
      expect(rig.watcher.pending).toBe(0);
    });
  });

  it('收场之后不再收信封', async () => {
    await withOwner(async (host) => {
      const store = automationStoreFor(host);
      const rig = rigOn(store);
      rig.watcher.expect(SESSION, taskOf(), WINDOW_KEY);

      rig.watcher.stop();

      expect(rig.listeners.size).toBe(0);
      expect(rig.watcher.pending).toBe(0);
      expect(await store.listRuns('daily')).toEqual([]);
    });
  });
});

describe('tasks §7.2：改任务定义不得追溯改写历史运行记录', () => {
  /**
   * 结局记录里的任务快照，取的是**交付那一刻**那一份。
   *
   * 结局时重新 `readTask()` 的备选被否掉：用户在任务跑着的时候改了名字，落下来的
   * 结局记录带的就是**新**定义，于是同一个窗口上 `claimed` 与 `succeeded` 两条记录
   * 里的任务定义对不上，而没有任何一处说得出为什么。
   */
  it('运行途中改了任务定义，落下来的结局记的仍是交付那一刻那一份', async () => {
    await withOwner(async (host) => {
      const store = automationStoreFor(host);
      const original = taskOf({ name: '每日汇总' });
      await store.writeTask(original);
      const rig = rigOn(store);
      rig.watcher.expect(SESSION, original, WINDOW_KEY);

      rig.emit('running');
      // 用户在这一刻把任务改名了。
      await store.writeTask(taskOf({ name: '改过的名字' }));
      rig.emit('idle');

      await until(async () => (await store.listRuns('daily')).length > 0);
      const runs = await store.listRuns('daily');
      expect(runs[0]?.task.name).toBe('每日汇总');
      // 盘上那份确实已经改了——证明上面那条不是因为压根没改成。
      expect((await store.readTask('daily'))?.name).toBe('改过的名字');
    });
  });
});

/**
 * **盯着的那些有保质期。**
 *
 * 一条既不到 `idle` 也不到 `error` 的会话（相位卡在 `needs-input` 上等一个永远不会
 * 来的答复、结局那一帧丢了、会话被别的路径接管），会**永久**占着一份完整的任务快照
 * （含 `prompt`）。后台服务是长跑进程，这是一条只涨不落的账。
 */
describe('盯太久就不盯了', () => {
  it('超过保质期的那一条被放掉，不再占着一份任务快照', async () => {
    await withOwner(async (host) => {
      let clock = T0;
      const rig = rigOn(automationStoreFor(host), { now: () => clock, ttlMs: 1_000 });
      rig.watcher.expect(SESSION, taskOf(), WINDOW_KEY);
      rig.emit('running');
      expect(rig.watcher.pending).toBe(1);

      // 保质期过了。收表挂在下一次交付上——那也正是唯一需要收一次的时刻。
      clock += 1_001;
      rig.watcher.expect('auto-daily-2', taskOf(), `${WINDOW_KEY}:next`);

      expect(rig.watcher.pending).toBe(1);
    });
  });

  /** **不补记录**：这个进程真的不知道那次运行跑成没跑成，编一条是更坏的选择。 */
  it('放掉的那一条不补任何运行记录，但留一条说得出主语的痕', async () => {
    await withOwner(async (host) => {
      const store = automationStoreFor(host);
      let clock = T0;
      const rig = rigOn(store, { now: () => clock, ttlMs: 1_000 });
      rig.watcher.expect(SESSION, taskOf(), WINDOW_KEY);

      clock += 1_001;
      rig.watcher.expect('auto-daily-2', taskOf(), `${WINDOW_KEY}:next`);

      expect(await store.listRuns('daily')).toEqual([]);
      const said = rig.errors.map((one) => (one instanceof Error ? one.message : String(one)));
      expect(said).toHaveLength(1);
      expect(said[0]).toContain(SESSION);
    });
  });

  /**
   * **收表不能只挂在下一次交付上。**
   *
   * 只挂 `expect()` 的话，收一次的前提是"还会有下一条运行被交付出去"。一台只有一条
   * 定时任务、而它因 `exhausted`（单次任务跑过了、生效区间到头了）被写回停用的机器上，
   * 那个前提永远不成立——`expect()` 此后再不被调，那份任务快照（含整份 `prompt`）
   * 留到进程退出为止，而后台服务是长跑进程。
   *
   * 判据落在**一条与它无关的会话推来的状态信封**上：那是宿主上"还有东西在动"最普遍
   * 的形态，也是这张表唯一还够得着的脉搏。
   */
  it('此后再没有新交付：一条不相干会话的状态信封也能把过期的那条收掉', async () => {
    await withOwner(async (host) => {
      const store = automationStoreFor(host);
      let clock = T0;
      const rig = rigOn(store, { now: () => clock, ttlMs: 1_000 });
      rig.watcher.expect(SESSION, taskOf(), WINDOW_KEY);
      rig.emit('running');
      expect(rig.watcher.pending).toBe(1);

      // 那条任务此后再不会被交付（被写回停用），于是 `expect()` 再不会被调到。
      clock += 1_001;
      rig.emit('running', undefined, '用户手动开的另一条会话');

      expect(rig.watcher.pending).toBe(0);
      // 仍然不补记录：这个进程真的不知道那次运行跑成没跑成。
      expect(await store.listRuns('daily')).toEqual([]);
      expect(rig.errors).toHaveLength(1);
    });
  });

  it('还没过保质期的一条都不许放掉——误判一次还在跑的运行是更贵的那种错', async () => {
    await withOwner(async (host) => {
      let clock = T0;
      const rig = rigOn(automationStoreFor(host), { now: () => clock, ttlMs: 1_000 });
      rig.watcher.expect(SESSION, taskOf(), WINDOW_KEY);

      clock += 999;
      rig.watcher.expect('auto-daily-2', taskOf(), `${WINDOW_KEY}:next`);

      expect(rig.watcher.pending).toBe(2);
      expect(rig.errors).toEqual([]);
    });
  });
});
