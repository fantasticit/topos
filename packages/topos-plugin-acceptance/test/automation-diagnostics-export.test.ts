/**
 * **诊断信息的导出**：把用户挑中的那几条，此刻在盘上的样子原样交出去。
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

import { idempotencyKeyOf, type AutomationTask } from '@topos/plugin-automation';

import { automationSessionIdOf } from '@topos/plugin-automation/node/dispatch';
import {
  automationStoreFor,
  provideAutomationScheduler,
} from '@topos/plugin-automation/node/host-state';
import {
  DIAGNOSTICS_BUNDLE_KIND,
  DIAGNOSTICS_BUNDLE_VERSION,
} from '@topos/plugin-automation/node/diagnostics/bundle';
import {
  createDiagnostics,
  DIAGNOSTICS_DIRNAME,
} from '@topos/plugin-automation/node/diagnostics/export';
import { selectionOf } from '@topos/plugin-automation/node/diagnostics/selection';
import type { ToposHost } from '@/host.js';
import { createPluginPlatformContext } from '@/plugin-platform-context.js';

import { openWorkspace, withHost as platformWithHost } from '@host-test/support.js';
import { OFFICIAL_PLUGIN_CATALOG } from './fixtures/official-plugin-catalog.js';
import {
  automationDiagnosticsDirOf,
  automationRunsDirOf,
  automationTaskDirOf,
  automationTaskKey,
} from '@topos/plugin-automation/node';

/** 本用例要官方插件的真实清单：缺省目录换成桌面发行策略选中的那一份。 */
const withHost: typeof platformWithHost = (run, options = {}) =>
  platformWithHost(run, { pluginCatalog: OFFICIAL_PLUGIN_CATALOG, ...options });

const T0 = Date.UTC(2026, 5, 1, 1, 0, 0);

function diagnosticsContext(host: ToposHost) {
  const context = createPluginPlatformContext(host);
  if (
    context.runtime === undefined ||
    context.userId === undefined ||
    context.pid === undefined ||
    context.diagnostics === undefined
  ) {
    throw new Error('测试宿主缺少诊断平台端口。');
  }
  return {
    process: context.runtime,
    userId: context.userId,
    pid: context.pid,
    diagnostics: context.diagnostics,
  };
}

const TASK: AutomationTask = {
  taskId: 'daily-report',
  name: '每日晨报',
  enabled: true,
  workspaceId: 'w1',
  prompt: '汇总昨天的进展。',
  approvedMode: 'read-only',
  networkRead: false,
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
    readonly missingTaskIds: readonly string[];
  };
  readonly environment: Record<string, unknown>;
  readonly scheduler: { readonly state: string };
  readonly unreadableWorkspaces: readonly string[];
  readonly tasks: readonly ExportedTask[];
  readonly runs: readonly {
    readonly taskId: string;
    readonly records: readonly unknown[];
    readonly note?: string;
  }[];
  readonly sessions: readonly ExportedSession[];
  readonly toolFailures: readonly {
    readonly sessionId: string;
    readonly workspaceId: string;
    readonly seq: number;
    readonly name: string;
    readonly kind: string;
    readonly callId: string;
    readonly status: string;
    readonly error?: unknown;
  }[];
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
  const receipt = (await createDiagnostics(diagnosticsContext(host)).export(
    selectionOf(params),
  )) as Receipt;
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
  const dir = automationTaskDirOf(host.process.layout, host.userId);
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

      /*
       * **引常量，不抄字面量。** 抄一份的话，"改了 `kind`/`version` 却没改用例"
       * 这件事不会有任何东西发现——而那三个常量存在的全部理由就是"只写一次"。
       */
      expect(receipt.path).toContain(automationDiagnosticsDirOf(host.process.layout, host.userId));
      expect(receipt.path.endsWith('.json')).toBe(true);
      expect(bundle.kind).toBe(DIAGNOSTICS_BUNDLE_KIND);
      expect(bundle.version).toBe(DIAGNOSTICS_BUNDLE_VERSION);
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

  /**
   * **探针自己炸了那一次，原因要落进包里。**
   *
   * `resolveSchedulerStatus` 对探针抛的错是吞掉后降级，于是这一格从前只有一句"答不
   * 上来"、没有原因——而那句降级文案指的正是这份包（「请到设置 → 诊断查看」）。
   * 用户照着走过来，看到的是一句同样答不上来的话。
   *
   * 判据落在**原因文本进没进包**，不在多出来的那个字段叫什么：包的形状是给人读的，
   * 而这条要守的是"照着那句指路走过来的人，能不能拿到可照着修的东西"。
   */
  it('后台服务探针抛错时，那条原因跟着进包，不只留一句答不上来', async () => {
    await withHost(async (host) => {
      provideAutomationScheduler(host, () => {
        throw new Error('心跳文件权限不足');
      });

      const { bundle } = await exportBundle(host);

      expect(JSON.stringify(bundle.scheduler)).toContain('心跳文件权限不足');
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
      expect(bundle.selection).toEqual({
        all: false,
        taskIds: [TASK.taskId],
        sessionIds: [],
        missingTaskIds: [],
      });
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

/**
 * 把一条任务的**运行记录流弄成中段损坏**：第一行是垃圾，第二行是一条正常记录。
 *
 * 这是真实的损坏形态（断电 / 盘满 / 进程被杀），也是 `EventStore` 唯一**不**容忍的
 * 那一种——末行撕裂会被就地截断修好，中段坏掉必须原样报错（`event-store.ts` 的
 * 「往前的每一片都早已写完，它们里面的任何损坏都不可能是最后一次写入被打断」）。
 *
 * **必须在这条流被碰过之前铺**：`loadStream` 的结果缓存在 store 上，先写后坏的话
 * 读到的是内存里那份好的，用例测的就成了别的东西。
 */
async function corruptRuns(host: ToposHost, taskId: string): Promise<void> {
  const dir = path.join(automationRunsDirOf(host.process.layout, host.userId), taskId);
  await mkdir(dir, { recursive: true });
  const good = JSON.stringify({
    seq: 2,
    value: {
      taskId,
      windowKey: idempotencyKeyOf(taskId, T0),
      at: T0,
      status: 'claimed',
      task: TASK,
    },
  });
  await writeFile(path.join(dir, 'events-00000.jsonl'), `{ 这不是 JSON\n${good}\n`, 'utf8');
}

describe('运行记录读不出来的那一档', () => {
  /**
   * **这一档正是最该被导出的那一条任务。**
   *
   * 只从运行记录推会话的话，`listRuns` 一抛，这条任务的全部现场一条都不进包——而
   * `runs[].note` 只说"运行记录未能取到"，一个字都没说"因此它的对话也没带"。
   * 这次改动的全部理由会在这里安静失效。盘上那些 `auto-<taskId>-*` 会话其实还在。
   */
  it('运行记录整条读不出来时，会话仍从盘上捞得回来', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      await automationStoreFor(host).writeTask(TASK);
      const sessionId = automationSessionIdOf(TASK.taskId, T0);
      await writeSession(host, 'w1', sessionId, said('这次跑了什么'));
      await corruptRuns(host, TASK.taskId);

      const { bundle } = await exportBundle(host, { taskIds: [TASK.taskId] });

      // 先证明这一档真的到了：运行记录那一格落的是说明，不是记录。
      expect(bundle.runs.find((one) => one.taskId === TASK.taskId)?.note ?? '').not.toBe('');
      // 而现场没丢。
      const kept = bundle.sessions.find((one) => one.sessionId === sessionId);
      expect(kept?.records).toHaveLength(3);
      expect(kept?.note).toBeUndefined();
    });
  });
});

describe('勾中的东西在导出这一刻已经没了', () => {
  /**
   * **少一条必须有一处说得出。**
   *
   * 用户挑完清单、弹窗还开着的时候把那条任务删了，再点导出：它不进 `tasks`、
   * 不进 `runs`、会话也不进。少了这一格，读包的人得自己拿 `taskIds` 与 `tasks[]`
   * 对差集才发现——而插件诊断导出的契约要求：没有任何一处说得出少的是哪一条，
   * 就不能把这份包称为完整导出。
   */
  it('勾中的任务盘上已不存在时，包里点名说出少了哪一条', async () => {
    await withHost(async (host) => {
      await automationStoreFor(host).writeTask(TASK);

      const { bundle } = await exportBundle(host, {
        taskIds: [TASK.taskId, 'deleted-while-picking'],
      });

      expect(bundle.selection.missingTaskIds).toEqual(['deleted-while-picking']);
      expect(bundle.tasks.map((one) => one.taskId)).toEqual([TASK.taskId]);
    });
  });
});

describe('计数与包里的内容同源', () => {
  /**
   * **没读到的那些不算进"已导出 N 段对话"。**
   *
   * 与 `runCount` 同一条口径（落 `note` 的不算）。数 `sessions.length` 的话，
   * 回执上那个数里可能有几段其实是两句"没读到"的说明，而收到文件的人要打开之后
   * 才发现。
   */
  it('sessionCount 只数真读到内容的那些', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      const store = automationStoreFor(host);
      await store.writeTask(TASK);
      await seedRun(host, TASK, T0, said('这次还在'));
      // 只留运行记录、不铺日志：这一条会落 note。
      await store.appendRun({
        task: TASK,
        windowKey: idempotencyKeyOf(TASK.taskId, T0 + 1_000),
        status: 'claimed',
      });

      const { receipt, bundle } = await exportBundle(host, { taskIds: [TASK.taskId] });

      expect(bundle.sessions).toHaveLength(2);
      expect(receipt.sessionCount).toBe(1);
    });
  });
});

describe('包里给会话标来处，与清单同一条判据', () => {
  /**
   * **格式对得上不等于真有那条任务。**
   *
   * 手工开一条就叫 `auto-x-1` 的会话：清单上它**不带**来处（`targets.ts` 核过了），
   * 包里若照标不误，同一件事在同一次操作里就有了两个答案。
   */
  it('名字碰巧像一次触发、但没有那条任务时，包里也不标来处', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      await writeSession(host, 'w1', 'auto-nobody-123', said('我只是名字长这样'));

      const { bundle } = await exportBundle(host);

      expect(
        bundle.sessions.find((one) => one.sessionId === 'auto-nobody-123')?.automationTaskId,
      ).toBeUndefined();
    });
  });
});

/**
 * **"没读到"那三档，每一档说的话都不一样——而说错了没有任何东西会报错。**
 *
 * 这一组守的正是措辞的**判据**，不是措辞本身：断言落在"某句话在不在"上，因为
 * 三档之间唯一的区别就是它们各自敢断言什么。
 */
describe('没读到的三档各说各的话', () => {
  it('有运行记录背书时，才说得出「留下了运行记录」', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      const store = automationStoreFor(host);
      await store.writeTask(TASK);
      // 只留记录、不铺日志。
      await store.appendRun({
        task: TASK,
        windowKey: idempotencyKeyOf(TASK.taskId, T0),
        status: 'claimed',
      });

      const { bundle } = await exportBundle(host, { taskIds: [TASK.taskId] });

      const gone = bundle.sessions.find(
        (one) => one.sessionId === automationSessionIdOf(TASK.taskId, T0),
      );
      expect(gone?.note ?? '').toContain('运行记录');
    });
  });

  /**
   * **直接勾一条会话时，这一趟根本没读过它的运行记录。**
   *
   * 它的标识形状像一次触发、那条任务也真的在——但这两样都不能背书"留下了运行记录"。
   * 说出来就是一句没有任何东西支撑的断言，而它正好长得像一条结论。
   */
  it('直接勾中的那条会话没了时，不假称它留下过运行记录', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      await automationStoreFor(host).writeTask(TASK);

      const { bundle } = await exportBundle(host, {
        // 形状像一次触发、任务也真在，但盘上没有这条会话，也没读过任何运行记录。
        sessionIds: [automationSessionIdOf(TASK.taskId, T0)],
      });

      const gone = bundle.sessions[0];
      expect(gone?.note ?? '').not.toBe('');
      expect(gone?.note ?? '').not.toContain('运行记录');
    });
  });

  /**
   * **工作区打不开是第三种，不能并进"它没了"。**
   *
   * 日志很可能好端端躺在盘上，只是这一趟问不上。说成"已被删除"会让排障的人放弃
   * 一条还救得回来的线索。
   */
  it('所在工作区打不开时，说的是打不开，不是没了', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      const store = automationStoreFor(host);
      // 任务指向一个从来没建起来、清单坏掉的工作区。
      const stranded: AutomationTask = { ...TASK, workspaceId: 'broken' };
      await store.writeTask(stranded);
      const manifest = host.process.layout.workspace(host.userId, 'broken').manifest;
      await mkdir(path.dirname(manifest), { recursive: true });
      await writeFile(manifest, '{ 这不是 JSON');
      await store.appendRun({
        task: stranded,
        windowKey: idempotencyKeyOf(stranded.taskId, T0),
        status: 'claimed',
      });

      const { bundle } = await exportBundle(host, { taskIds: [stranded.taskId] });

      const note = bundle.sessions[0]?.note ?? '';
      expect(note).toContain('打不开');
      expect(note).not.toContain('已被删除');
      // 那个工作区本身也要在包里点名，两处对得上。
      expect(bundle.unreadableWorkspaces).toContain('broken');
    });
  });
});

/**
 * **失败的工具调用，摊成一张表。**
 *
 * 这些事实本来就在包里——每条会话的 `records` 是原样的事件流，`tool.finished` 上带着
 * 工具名、结局与那条错。问题是要用它得先在几千条事件里自己筛，而"定期看看最近哪些
 * 工具在报错"恰恰是最常做的一件事。包里多一张摊平的表，读包的人不必写脚本。
 *
 * **只收 `error` 那一档。** `rejected` 是审批没通过、`cancelled` 是运行被中断——两者
 * 都是有人做了决定，不是坏了。混进来的话，这张表会被自己拒绝掉的调用淹掉，而那些
 * 一个都不用修。
 */
describe('导出包里的工具调用错误汇总', () => {
  const toolEvents = (): readonly SessionEvent[] =>
    [
      { type: 'run.model', runId: 'r1', model: 'demo', profileId: 'p1' },
      { type: 'user.message', text: '跑一下' },
      {
        type: 'tool.finished',
        callId: 'c-ok',
        kind: 'read',
        name: 'Read',
        status: 'ok',
        durationMs: 12,
      },
      {
        type: 'tool.finished',
        callId: 'c-bad',
        kind: 'command',
        name: 'Bash',
        status: 'error',
        durationMs: 34,
        error: { code: 'command-failed', message: '退出码 127' },
      },
      {
        type: 'tool.finished',
        callId: 'c-rejected',
        kind: 'command',
        name: 'Bash',
        status: 'rejected',
      },
      {
        type: 'tool.finished',
        callId: 'c-cancelled',
        kind: 'command',
        name: 'Bash',
        status: 'cancelled',
      },
    ] as unknown as readonly SessionEvent[];

  it('把失败那次摊出来，带着工具名、所属会话与原样的那条错', async () => {
    await withHost(async (host) => {
      await writeSession(host, 'w1', 'sess-tools', toolEvents());

      const { bundle } = await exportBundle(host);

      expect(bundle.toolFailures).toHaveLength(1);
      expect(bundle.toolFailures[0]).toMatchObject({
        sessionId: 'sess-tools',
        workspaceId: 'w1',
        name: 'Bash',
        kind: 'command',
        callId: 'c-bad',
        status: 'error',
        error: { code: 'command-failed', message: '退出码 127' },
      });
    });
  });

  it('成功的那次不进表——这张表回答的是"哪些要修"', async () => {
    await withHost(async (host) => {
      await writeSession(host, 'w1', 'sess-tools', toolEvents());

      const { bundle } = await exportBundle(host);

      expect(bundle.toolFailures.map((one) => one.callId)).not.toContain('c-ok');
    });
  });

  it('审批未通过与被中断的都不算错误——它们是有人做了决定，不是坏了', async () => {
    await withHost(async (host) => {
      await writeSession(host, 'w1', 'sess-tools', toolEvents());

      const { bundle } = await exportBundle(host);
      const ids = bundle.toolFailures.map((one) => one.callId);

      expect([ids.includes('c-rejected'), ids.includes('c-cancelled')]).toEqual([false, false]);
    });
  });

  it('**子会话里的错误一样进表**——最难查的那一批恰恰在派出去的那一层', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      await writeSession(host, 'w1', 'parent', said('派个专家出去'));
      await writeSession(host, 'w1', 'parent--sub-a1', [
        ...said('我是子代理'),
        {
          type: 'tool.finished',
          callId: 'c-child',
          kind: 'command',
          name: 'Bash',
          status: 'error',
          error: { code: 'command-failed', message: '子代理这边炸了' },
        },
      ] as unknown as readonly SessionEvent[]);

      const { bundle } = await exportBundle(host, { sessionIds: ['parent'] });

      /*
       * 子会话不单独占一行（上面那条用例守着），它挂在父的 `children` 上——因此这张表
       * 若只扫顶层 `records`，这条错就整个消失了，而它恰恰是最难查的那一类。
       */
      expect(bundle.toolFailures.map((one) => one.callId)).toEqual(['c-child']);
      expect(bundle.toolFailures[0]).toMatchObject({
        sessionId: 'parent--sub-a1',
        workspaceId: 'w1',
        name: 'Bash',
      });
    });
  });

  it('同一条会话里按流内序号排——这张表能说的先后只有这一种', async () => {
    await withHost(async (host) => {
      await writeSession(host, 'w1', 'sess-order', [
        ...said('连着炸三次'),
        { type: 'tool.finished', callId: 'c-1', kind: 'command', name: 'Bash', status: 'error' },
        { type: 'tool.finished', callId: 'c-ok', kind: 'read', name: 'Read', status: 'ok' },
        { type: 'tool.finished', callId: 'c-2', kind: 'command', name: 'Bash', status: 'error' },
        { type: 'tool.finished', callId: 'c-3', kind: 'command', name: 'Bash', status: 'error' },
      ] as unknown as readonly SessionEvent[]);

      const { bundle } = await exportBundle(host);

      expect(bundle.toolFailures.map((one) => one.callId)).toEqual(['c-1', 'c-2', 'c-3']);
      const seqs = bundle.toolFailures.map((one) => one.seq);
      expect(seqs).toEqual([...seqs].sort((left, right) => left - right));
    });
  });

  /*
   * **这张表刻意不带时刻**，因为协议里就没有：`ToolFinishedEvent` 与存储信封
   * `StoredRecord` 都不带时间，会话导出那一层也不带。曾经有过一个 `at` 字段，它的两个
   * 来源一个都不存在，于是恒为缺席、按时刻排序那一支恒不可达——而类型上写着它存在，
   * 读代码的人会据此以为答得出"这条是什么时候炸的"。
   *
   * 判据钉在**字段不在**上，不在"它等于几"上：后者对一个恒为 undefined 的字段永远成立，
   * 说不出任何东西。
   */
  it('不带时刻字段——协议里没有时间，就不假装有', async () => {
    await withHost(async (host) => {
      await writeSession(host, 'w1', 'sess-tools', toolEvents());

      const { bundle } = await exportBundle(host);

      expect(bundle.toolFailures).toHaveLength(1);
      expect(Object.keys(bundle.toolFailures[0]!)).not.toContain('at');
    });
  });

  it('一条工具错误都没有时是空表，不是缺席——读包的人要分得开"没有"与"没这一项"', async () => {
    await withHost(async (host) => {
      await writeSession(host, 'w1', 'sess-clean', said('随便说点什么'));

      const { bundle } = await exportBundle(host);

      expect(bundle.toolFailures).toEqual([]);
    });
  });
});

/**
 * **「在文件夹中显示」那一路。**
 *
 * 它有三件事只有用例说得清，而此前一条都没有：三个平台各走一条命令、认不出的平台
 * 报的话里要带**用户自己够得着的路径**、以及目录还没建过时先建再开。
 *
 * 最后一件是有代价的那一件：不先建目录，一个从没导过诊断的用户点这颗钮，
 * 拿到的是操作系统一句「找不到该文件夹」——而那句话既不是事实（它只是还没被创建），
 * 也没告诉他下一步该做什么。
 */
describe('打开诊断信息所在的文件夹', () => {
  it.each([
    ['darwin', 'open'],
    ['win32', 'explorer.exe'],
    ['linux', 'xdg-open'],
  ])('%s 上调用它自己的文件管理器', async (platform, command) => {
    await withHost(async (host) => {
      const calls: { command: string; args: readonly string[] }[] = [];
      const port = createDiagnostics(diagnosticsContext(host), {
        platform,
        run: async (one) => {
          calls.push(one);
        },
      });

      const result = await port.reveal();

      expect(calls[0]?.command).toBe(command);
      // 打开的就是它自己那个目录，不是别处。
      expect(result.path).toBe(automationDiagnosticsDirOf(host.process.layout, host.userId));
      // 目录先建出来：一次都没导过的用户点它，不该撞上「找不到该文件夹」。
      expect((await stat(result.path)).isDirectory()).toBe(true);
    });
  });

  /*
   * 认不出的平台上**不能只说"不支持"**：那句话里必须带上那个目录，
   * 否则用户连手动去哪儿找都不知道。
   */
  it('认不出的平台报出的话里带着那个目录', async () => {
    await withHost(async (host) => {
      const port = createDiagnostics(diagnosticsContext(host), {
        platform: 'sunos',
        run: async () => undefined,
      });

      await expect(port.reveal()).rejects.toThrow(DIAGNOSTICS_DIRNAME);
    });
  });
});
