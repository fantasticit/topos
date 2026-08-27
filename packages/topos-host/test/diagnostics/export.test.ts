/**
 * **任务诊断信息的导出**：把用户挑中的那几条，此刻在盘上的样子原样交出去。
 *
 * ## 它要回答的问题
 *
 * 上一版这份包只装定时任务的配置与运行记录，于是「这次到底跑出了什么」根本答不了——
 * `AutomationRunRecord` 里只有窗口、结局与一份任务定义的快照，一个字的过程都没有。
 * 排障的人拿到它，能说清"任务定义是哪一版"，说不清"它读了什么、调了什么、错在哪"。
 *
 * 现在包里装的是**用户挑中的那些任务的全部运行现场**：
 *
 *  - 任务文档的原文（不是解析后的对象——解析层若改写了什么，只有原字节说得出真相）；
 *  - 读不出来的那些也在，带着它们各自那条错；
 *  - 每条任务的运行记录，连同其中的定义快照；
 *  - **每一次运行开出来的那条会话的完整事件流**，连同它派出去的子会话；
 *  - 环境事实与后台服务此刻的处境。
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { openSessionLog } from '@topos/core';
import type { SessionEvent } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { automationSessionIdOf } from '@/automation/dispatch.js';
import { idempotencyKeyOf } from '@/automation/schedule.js';
import { automationTaskDirSegments, automationTaskKey } from '@/automation/store.js';
import type { AutomationTask } from '@/automation/store.js';
import { automationStoreFor, provideAutomationScheduler } from '@/automation/wiring.js';
import { handleDiagnostics } from '@/diagnostics-rpc.js';
import type { ToposHost } from '@/host.js';

import { openWorkspace, withHost } from '../support.js';

const T0 = Date.UTC(2026, 5, 1, 1, 0, 0);

const TASK: AutomationTask = {
  taskId: 'daily-report',
  name: '每日晨报',
  enabled: true,
  workspaceId: 'w1',
  prompt: '汇总昨天的进展。',
  approvedMode: 'read-only',
  timeZone: 'Asia/Shanghai',
  graceSeconds: 300,
  effectiveRange: { fromDate: null, untilDate: null },
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
};

const OTHER: AutomationTask = { ...TASK, taskId: 'weekly-digest', name: '每周汇总' };

interface ExportedTask {
  readonly taskId: string;
  readonly path: string;
  readonly raw?: string;
  readonly parseError?: string;
  readonly savedAtEpochMs?: number;
}

interface ExportedSession {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly automationTaskId?: string;
  readonly records: readonly { readonly value: { readonly type: string } }[];
  readonly children: readonly { readonly sessionId: string }[];
  readonly note?: string;
}

interface Bundle {
  readonly kind: string;
  readonly version: number;
  readonly exportedAt: number;
  readonly selection: {
    readonly all: boolean;
    readonly taskIds: readonly string[];
    readonly sessionIds: readonly string[];
  };
  readonly environment: Record<string, unknown>;
  readonly scheduler: { readonly state: string };
  readonly tasks: readonly ExportedTask[];
  readonly runs: readonly { readonly taskId: string; readonly records: readonly unknown[] }[];
  readonly sessions: readonly ExportedSession[];
}

interface Receipt {
  readonly path: string;
  readonly taskCount: number;
  readonly runCount: number;
  readonly sessionCount: number;
  readonly bytes: number;
}

async function exportBundle(
  host: ToposHost,
  params: Record<string, unknown> = {},
): Promise<{ receipt: Receipt; bundle: Bundle }> {
  const receipt = (await handleDiagnostics(host, 'diagnostics.export', params)) as Receipt;
  if (typeof receipt.path !== 'string') {
    throw new Error(`回执里没有落点：${JSON.stringify(receipt)}`);
  }
  return { receipt, bundle: JSON.parse(await readFile(receipt.path, 'utf8')) as Bundle };
}

async function writeSession(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
  events: readonly SessionEvent[],
): Promise<void> {
  const workspace = await host.workspaceOf(workspaceId);
  await openSessionLog({ store: workspace.events, sessionId }).append(events);
}

const said = (text: string): readonly SessionEvent[] =>
  [
    { type: 'run.model', runId: 'r1', model: 'demo', profileId: 'p1' },
    { type: 'user.message', text },
    { type: 'assistant.message', text: '好' },
  ] as unknown as readonly SessionEvent[];

/** 往任务目录里塞一份**真的坏掉的**文档：列举得到、解析不了。 */
async function seedBroken(host: ToposHost, taskId: string): Promise<void> {
  const dir = path.join(host.process.home, ...automationTaskDirSegments(host.userId));
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${taskId}.json`), '{ "graceSeconds": -1 }', 'utf8');
}

/** 给一条任务留一次运行记录，并把它那次触发开出来的会话也铺在盘上。 */
async function seedRun(
  host: ToposHost,
  task: AutomationTask,
  windowStart: number,
  events: readonly SessionEvent[],
): Promise<string> {
  await automationStoreFor(host).appendRun({
    task,
    windowKey: idempotencyKeyOf(task.taskId, windowStart),
    status: 'claimed',
  });
  const sessionId = automationSessionIdOf(task.taskId, windowStart);
  await writeSession(host, task.workspaceId ?? 'w1', sessionId, events);
  return sessionId;
}

describe('导出的落点与形状', () => {
  it('落在数据根的 diagnostics 目录下，回执指得到那个文件', async () => {
    await withHost(async (host) => {
      const { receipt, bundle } = await exportBundle(host);

      expect(receipt.path).toContain(path.join(host.process.home, 'diagnostics'));
      expect(receipt.path.endsWith('.json')).toBe(true);
      expect(bundle.kind).toBe('topos.diagnostics');
      expect(bundle.version).toBe(2);
    });
  });

  it('导两次是两份文件，后一次不覆盖前一次', async () => {
    await withHost(async (host) => {
      const first = await exportBundle(host);
      const second = await exportBundle(host);

      expect(second.receipt.path).not.toBe(first.receipt.path);
    });
  });

  /**
   * **回执上那个字节数不是装饰。**
   *
   * 这份包现在装的是完整对话正文，一条跑了几百次的任务能让它涨到几百 MB。用户要把它
   * 发出去，而"发之前先知道它有多大"是他唯一能自己做的判断——屏幕上只有一串路径时，
   * 他要打开文件管理器才看得出这件事。
   */
  it('回执报出这份包有多大，且与盘上那个文件对得上', async () => {
    await withHost(async (host) => {
      const { receipt } = await exportBundle(host);

      expect(receipt.bytes).toBe((await stat(receipt.path)).size);
    });
  });
});

describe('导出的内容：定时任务那一半', () => {
  it('任务文档的**原文**在包里，连同它最后一次保存的时刻', async () => {
    await withHost(async (host) => {
      await automationStoreFor(host).writeTask(TASK);

      const { bundle } = await exportBundle(host);

      const row = bundle.tasks.find((one) => one.taskId === TASK.taskId);
      expect(row?.path).toBe(automationTaskKey(host.userId, TASK.taskId));
      // **原样的字节**：解析后的对象说不出"解析层有没有改写过什么"。
      expect(JSON.parse(row?.raw ?? '{}')).toMatchObject({ name: '每日晨报', enabled: true });
      expect(typeof row?.savedAtEpochMs).toBe('number');
      expect(row?.parseError).toBeUndefined();
    });
  });

  /**
   * **读不出来的那份也要在包里。**
   *
   * 「定时任务」那一页撞上一份坏文档会整份读不出来（`listTasks` 的语义），而那份
   * 坏文档恰恰是排障最想看的东西。整包因为一份坏文档而导不出来，等于把唯一的线索
   * 连同其余全部事实一起弄丢。
   */
  it('读不出来的那份带着它那条错一起进包，其余的照旧', async () => {
    await withHost(async (host) => {
      await automationStoreFor(host).writeTask(TASK);
      await seedBroken(host, 'broken-one');

      const { bundle } = await exportBundle(host);

      const broken = bundle.tasks.find((one) => one.taskId === 'broken-one');
      expect(broken?.parseError ?? '').not.toBe('');
      expect(broken?.raw).toContain('graceSeconds');
      expect(bundle.tasks.map((one) => one.taskId).sort()).toEqual(['broken-one', 'daily-report']);
    });
  });

  it('运行记录连同其中的定义快照一并带上', async () => {
    await withHost(async (host) => {
      const store = automationStoreFor(host);
      await store.writeTask(TASK);
      await store.appendRun({
        task: TASK,
        windowKey: idempotencyKeyOf(TASK.taskId, T0),
        status: 'claimed',
        detail: '已到达触发时间，本次执行已提交。',
      });

      const { receipt, bundle } = await exportBundle(host);

      const runs = bundle.runs.find((one) => one.taskId === TASK.taskId)?.records ?? [];
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ status: 'claimed', task: { name: '每日晨报' } });
      expect(receipt.taskCount).toBe(1);
      expect(receipt.runCount).toBe(1);
    });
  });

  it('环境事实与后台服务那一档都在——时间类故障靠它们才判得动', async () => {
    await withHost(async (host) => {
      provideAutomationScheduler(host, () => ({
        state: 'running',
        detail: '后台服务运行正常。',
      }));

      const { bundle } = await exportBundle(host);

      expect(bundle.environment).toMatchObject({
        userId: host.userId,
        home: host.process.home,
        platform: process.platform,
      });
      expect(typeof bundle.environment.hostTimeZone).toBe('string');
      expect(typeof bundle.exportedAt).toBe('number');
      expect(bundle.scheduler.state).toBe('running');
    });
  });
});

describe('导出的内容：运行现场那一半', () => {
  /**
   * **这是这次改动的全部理由。**
   *
   * 勾中一条定时任务，包里要有它**每一次运行实际干了什么**——运行记录只说得出
   * "跑过、结局是 claimed"，说不出模型读了什么、调了什么、错在哪。
   */
  it('勾中一条定时任务，它每一次运行开出来的会话都跟着进包', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      await automationStoreFor(host).writeTask(TASK);
      const first = await seedRun(host, TASK, T0, said('第一次跑'));
      const second = await seedRun(host, TASK, T0 + 86_400_000, said('第二次跑'));

      const { receipt, bundle } = await exportBundle(host, { taskIds: [TASK.taskId] });

      expect(bundle.sessions.map((one) => one.sessionId).sort()).toEqual([first, second].sort());
      expect(receipt.sessionCount).toBe(2);
      const one = bundle.sessions.find((row) => row.sessionId === first);
      // **原样的事件流**，不是摘要：包里放的是事实。
      expect(one?.records.map((record) => record.value.type)).toEqual([
        'run.model',
        'user.message',
        'assistant.message',
      ]);
      expect(one?.automationTaskId).toBe(TASK.taskId);
    });
  });

  /**
   * **勾选真的是过滤。**
   *
   * 没有这条，一个"收下参数但照旧全导"的实现会在其余每一条用例上照样绿——而用户
   * 以为自己只发了一条任务的正文，实际发出去的是这台机器上的全部。
   */
  it('没勾中的任务，它的定义、运行记录与会话一样都不进包', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      const store = automationStoreFor(host);
      await store.writeTask(TASK);
      await store.writeTask(OTHER);
      await seedRun(host, TASK, T0, said('该带走的'));
      await seedRun(host, OTHER, T0, said('不该带走的'));

      const { bundle } = await exportBundle(host, { taskIds: [TASK.taskId] });

      expect(bundle.tasks.map((one) => one.taskId)).toEqual([TASK.taskId]);
      expect(bundle.runs.map((one) => one.taskId)).toEqual([TASK.taskId]);
      expect(bundle.sessions.map((one) => one.sessionId)).toEqual([
        automationSessionIdOf(TASK.taskId, T0),
      ]);
      expect(bundle.selection).toEqual({ all: false, taskIds: [TASK.taskId], sessionIds: [] });
    });
  });

  it('勾中一条对话，它派出去的子会话一并带上', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      await writeSession(host, 'w1', 'parent', said('派个专家出去'));
      await writeSession(host, 'w1', 'parent--sub-a1', said('我是子代理'));

      const { bundle } = await exportBundle(host, { sessionIds: ['parent'] });

      const row = bundle.sessions.find((one) => one.sessionId === 'parent');
      /*
       * 子会话跟着父的走。少了它，「这一轮到底在哪儿卡住的」在派出去专家的那些运行里
       * 根本答不了——大头全在子会话里。
       */
      expect(row?.children.map((child) => child.sessionId)).toEqual(['parent--sub-a1']);
      // 它自己不再单独占一行：同一份内容在包里出现两次会让读包的人以为是两次运行。
      expect(bundle.sessions.map((one) => one.sessionId)).toEqual(['parent']);
    });
  });

  /**
   * **一条会话读不出来，落在它自己那一格上，其余照旧。**
   *
   * 这与「任务文档坏了」是同一条规矩：这份包的价值就在于尽量全，为一条读不到的日志
   * 让整包导不出来，等于把其余全部事实一起弄丢。
   */
  it('运行记录在、那次的会话日志却没了：那一条落说明，其余照旧', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      const store = automationStoreFor(host);
      await store.writeTask(TASK);
      const kept = await seedRun(host, TASK, T0, said('这次还在'));
      // 只留运行记录，不铺会话日志：那条会话在盘上根本不存在。
      await store.appendRun({
        task: TASK,
        windowKey: idempotencyKeyOf(TASK.taskId, T0 + 1_000),
        status: 'claimed',
      });

      const { bundle } = await exportBundle(host, { taskIds: [TASK.taskId] });

      const gone = bundle.sessions.find(
        (one) => one.sessionId === automationSessionIdOf(TASK.taskId, T0 + 1_000),
      );
      expect(gone?.note ?? '').not.toBe('');
      expect(gone?.records).toEqual([]);
      // 好的那条一个字都没少。
      expect(bundle.sessions.find((one) => one.sessionId === kept)?.records).toHaveLength(3);
    });
  });

  /**
   * **一个都不给 = 全导。**
   *
   * 这条路要留着：用户说不清"是哪条任务"的时候，全导仍然是对的做法，而它也是这份包
   * 此前唯一的形态。
   */
  it('不给选择时把全部任务与全部对话都装进去', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      const store = automationStoreFor(host);
      await store.writeTask(TASK);
      await store.writeTask(OTHER);
      await seedRun(host, TASK, T0, said('一'));
      await seedRun(host, OTHER, T0, said('二'));
      await writeSession(host, 'w1', 'hand-written', said('手工开的'));

      const { bundle } = await exportBundle(host);

      expect(bundle.selection.all).toBe(true);
      expect(bundle.tasks.map((one) => one.taskId).sort()).toEqual([TASK.taskId, OTHER.taskId]);
      expect(bundle.sessions.map((one) => one.sessionId)).toContain('hand-written');
      expect(bundle.sessions).toHaveLength(3);
    });
  });
});

/**
 * **全导那条路是另一段代码**（`everySession`），它自己会漏掉这一条。
 *
 * 勾选那条路上"派生日志不各占一行"由上面那条守着；全导时枚举的是盘上的全部标识，
 * 不滤的话，子代理那份日志会在包里出现两次——一次跟着父会话，一次自己占一行，
 * 而读包的人会以为那是两次不同的运行。
 */
describe('全导时的派生日志', () => {
  it('子会话不在顶层各占一行，只跟着父会话走', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      await writeSession(host, 'w1', 'parent', said('派个专家出去'));
      await writeSession(host, 'w1', 'parent--sub-a1', said('我是子代理'));

      const { bundle } = await exportBundle(host);

      expect(bundle.sessions.map((one) => one.sessionId)).toEqual(['parent']);
      expect(
        bundle.sessions.find((one) => one.sessionId === 'parent')?.children.map((c) => c.sessionId),
      ).toEqual(['parent--sub-a1']);
    });
  });
});
