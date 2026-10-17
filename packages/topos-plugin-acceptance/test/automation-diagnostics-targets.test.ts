/**
 * **导出之前那张让用户挑的清单**（`diagnostics.targets`）。
 *
 * 这一层守的东西只有一件：清单说的话与盘上的事实一致。它有四种说错的方式，
 * 每一种在屏幕上都完全看不出破绽——
 *
 *  - 少列了某个工作区的会话（用户挑不到那一条，而他确信自己开过）；
 *  - 把子代理与成员那些派生日志当成用户开的对话列出来（清单里凭空多出一堆他没开过的）；
 *  - 为了凑一截摘要把整份日志读上来（几十份日志、几百 MB，只为一行文字）；
 *  - 一个工作区打不开就整张清单塌掉（唯一的线索连同其余全部事实一起弄丢）。
 */
import { mkdir, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { openSessionLog } from '@topos/core';
import type { SessionEvent } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { automationSessionIdOf } from '@topos/plugin-automation/node/dispatch';
import { type AutomationTask } from '@topos/plugin-automation';
import { automationStoreFor } from '@topos/plugin-automation/node/host-state';
import { collectDiagnosticsTargets as collectPluginDiagnosticsTargets } from '@topos/plugin-automation/node/diagnostics/targets';
import type { ToposHost } from '@/host.js';
import { createPluginPlatformContext } from '@/plugin-platform-context.js';

import { openWorkspace, withHost } from '@host-test/support.js';
import {
  automationRunsDirSegments,
  automationTaskDirSegments,
} from '@topos/plugin-automation/node';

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

const collectDiagnosticsTargets = (host: ToposHost) =>
  collectPluginDiagnosticsTargets(diagnosticsContext(host));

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

async function writeSession(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
  events: readonly SessionEvent[],
): Promise<void> {
  const workspace = await host.workspaceOf(workspaceId);
  await openSessionLog({ store: workspace.events, sessionId }).append(events);
}

/** 一条像样的会话：开头一条运行留痕，然后用户说话。 */
const said = (text: string): readonly SessionEvent[] =>
  [
    { type: 'run.model', runId: 'r1', model: 'demo', profileId: 'p1' },
    { type: 'user.message', text },
  ] as unknown as readonly SessionEvent[];

/** 往任务目录里塞一份**真的坏掉的**文档：列举得到、解析不了。 */
async function seedBroken(host: ToposHost, taskId: string): Promise<void> {
  const dir = path.join(host.process.home, ...automationTaskDirSegments(host.userId));
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${taskId}.json`), '{ "graceSeconds": -1 }', 'utf8');
}

describe('diagnostics.targets 的对话那一组', () => {
  it('跨全部工作区都列得出来——排障的人不知道那条对话开在哪个空间里', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      await openWorkspace(host, 'w2');
      await writeSession(host, 'w1', 's-one', said('第一个空间里的对话'));
      await writeSession(host, 'w2', 's-two', said('第二个空间里的对话'));

      const targets = await collectDiagnosticsTargets(host);

      expect(
        targets.sessions.map((one) => ({
          sessionId: one.sessionId,
          workspaceId: one.workspaceId,
          title: one.title,
        })),
      ).toEqual(
        expect.arrayContaining([
          { sessionId: 's-one', workspaceId: 'w1', title: '第一个空间里的对话' },
          { sessionId: 's-two', workspaceId: 'w2', title: '第二个空间里的对话' },
        ]),
      );
    });
  });

  /**
   * **派生日志不占一行。**
   *
   * 子代理与成员的日志是一次运行的内部构造，用户从来没有"开"过它们。列出来的后果是
   * 清单里凭空多出几条他不认识的对话，而勾中之后导出的又是同一份内容——它们本来就
   * 跟着父会话一起走（`childLogsOf`）。
   */
  it('子代理与成员那些派生日志不出现在清单上', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      await writeSession(host, 'w1', 'parent', said('派个专家出去'));
      await writeSession(host, 'w1', 'parent--sub-a1', said('我是子代理'));

      const targets = await collectDiagnosticsTargets(host);

      expect(targets.sessions.map((one) => one.sessionId)).toEqual(['parent']);
    });
  });

  /**
   * **一截摘要不许把整份日志读上来。**
   *
   * 判据落在**读了几条记录**上，不落在"摘要对不对"上：后者在一个把整份日志读完再取
   * 第一条的实现下照样绿，而那正是这条要防的东西——一台跑了半年的机器上，为了凑
   * 一张清单的标题要读几百 MB。
   */
  it('摘要只读到第一句用户消息就收手，不把整份日志读完', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      const tail: SessionEvent[] = [];
      for (let nth = 0; nth < 200; nth += 1) {
        tail.push({ type: 'assistant.message', text: `第 ${String(nth)} 条` } as SessionEvent);
      }
      await writeSession(host, 'w1', 's-long', [...said('开头这一句'), ...tail]);

      /*
       * 数**真的被消费掉了几条**：`workspaceOf` 带缓存，这里换掉的就是取摘要那一步
       * 会拿到的同一个事件存储。计数落在迭代器上而不是调用次数上——一次
       * `read()` 调用把两百条全拉完，与读到第二条就 `break`，在调用次数上没有区别。
       */
      const workspace = await host.workspaceOf('w1');
      const events = workspace.events as unknown as {
        read: (stream: string, fromSeq?: number) => AsyncIterable<unknown>;
      };
      let readRecords = 0;
      const original = events.read.bind(events);
      events.read = (stream: string, fromSeq?: number): AsyncIterable<unknown> => ({
        async *[Symbol.asyncIterator]() {
          for await (const record of original(stream, fromSeq)) {
            readRecords += 1;
            yield record;
          }
        },
      });

      const targets = await collectDiagnosticsTargets(host);

      expect(targets.sessions.find((one) => one.sessionId === 's-long')?.title).toBe('开头这一句');
      /*
       * **上界与下界都要。**
       *
       * 只写上界的话，这条用例会静默退化成什么都没测：计数器靠 `workspaceOf` 返回的
       * 是与取摘要那一步同一个缓存实例才生效，哪天缓存策略变了、或取数换了条路，
       * `readRecords` 恒为 0，而 `0 <= 4` 照样绿——**探针脱落与实现变好在断言上
       * 长得一模一样**。
       */
      expect(readRecords).toBeGreaterThan(0);
      // 开头那条留痕 + 那一句，读到就停。整份是 202 条。
      expect(readRecords).toBeLessThanOrEqual(4);
    });
  });

  it('工作区打不开时被记名报出来，其余的照旧列', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      await writeSession(host, 'w1', 's-one', said('好的那一条'));
      const manifest = host.process.layout.workspace(host.userId, 'broken').manifest;
      await mkdir(path.dirname(manifest), { recursive: true });
      await writeFile(manifest, '{ 这不是 JSON');

      const targets = await collectDiagnosticsTargets(host);

      expect(targets.unreadableWorkspaces).toEqual(['broken']);
      expect(targets.sessions.map((one) => one.sessionId)).toContain('s-one');
    });
  });

  /**
   * **一次触发开出来的会话要认得出它的来处。**
   *
   * 少了这一位，清单上那一行叫 `auto-daily-report-1780000000000`——用户看着它，
   * 说不出这是哪条定时任务的哪一次。
   */
  it('由定时任务触发的会话标着是哪条任务', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      await automationStoreFor(host).writeTask(TASK);
      const sessionId = automationSessionIdOf(TASK.taskId, T0);
      await writeSession(host, 'w1', sessionId, said('汇总昨天的进展。'));

      const targets = await collectDiagnosticsTargets(host);

      expect(targets.sessions.find((one) => one.sessionId === sessionId)?.automationTaskId).toBe(
        TASK.taskId,
      );
    });
  });

  /**
   * **格式对得上不等于真有那条任务。**
   *
   * 用户完全可以手工开一条就叫这个名字的会话。标上一条并不存在的任务，等于在清单上
   * 摆一句假话，而他会照着去「定时任务」里找那条任务。
   */
  it('名字碰巧像一次触发、但没有那条任务时，不标来处', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      await writeSession(host, 'w1', 'auto-nobody-123', said('我只是名字长这样'));

      const targets = await collectDiagnosticsTargets(host);

      expect(
        targets.sessions.find((one) => one.sessionId === 'auto-nobody-123')?.automationTaskId,
      ).toBeUndefined();
    });
  });
});

describe('diagnostics.targets 的定时任务那一组', () => {
  it('列得出名字、启停与运行次数', async () => {
    await withHost(async (host) => {
      const store = automationStoreFor(host);
      await store.writeTask(TASK);
      await store.appendRun({
        task: TASK,
        windowKey: `sched.v1:${TASK.taskId}:${String(T0)}`,
        status: 'claimed',
      });

      const targets = await collectDiagnosticsTargets(host);

      expect(targets.tasks).toEqual([
        { taskId: 'daily-report', name: '每日晨报', enabled: true, runCount: 1 },
      ]);
    });
  });

  /**
   * **读不出来的那份必须在清单上。**
   *
   * 它恰恰是排障最想带走的东西。整张清单因为它而打不开，或者它安静地不出现，
   * 都等于把唯一的线索弄丢——而后者用户根本不会发现。
   */
  it('解析不了的那份也列出来，带着它那条错', async () => {
    await withHost(async (host) => {
      await automationStoreFor(host).writeTask(TASK);
      await seedBroken(host, 'broken-one');

      const targets = await collectDiagnosticsTargets(host);

      const broken = targets.tasks.find((one) => one.taskId === 'broken-one');
      expect(broken?.unreadable ?? '').not.toBe('');
      expect(targets.tasks.map((one) => one.taskId).sort()).toEqual(['broken-one', 'daily-report']);
    });
  });
});

/**
 * **清单的顺序是宿主排的，而它必须是时间序。**
 *
 * 会话标识是随机 uuid，字典序与时间毫无关系。按标识排的话，用户照着第一条去找
 * "刚才那次"，找到的可能是半年前那一条——而屏幕上没有任何东西说得出这件事
 * （`ReplayCenter` 当初只能把这件事写在注释里，因为它手上没有时刻）。
 */
describe('diagnostics.targets 的顺序', () => {
  it('最近开的排最前，答不出时刻的排最后', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      // 按标识字典序是 a/b/c，按时间应当是 c（最新）→ a → b。
      await writeSession(host, 'w1', 'a-old', said('旧的'));
      await writeSession(host, 'w1', 'b-older', said('更旧的'));
      await writeSession(host, 'w1', 'c-new', said('最新的'));
      const layout = host.process.layout;
      const stamp = async (sessionId: string, at: number): Promise<void> => {
        const segment = layout.session(host.userId, 'w1', sessionId).eventsSegment(0);
        await utimes(segment, new Date(at), new Date(at));
      };
      await stamp('a-old', T0 - 2 * 86_400_000);
      await stamp('b-older', T0 - 5 * 86_400_000);
      await stamp('c-new', T0);

      const targets = await collectDiagnosticsTargets(host);

      expect(targets.sessions.map((one) => one.sessionId)).toEqual(['c-new', 'a-old', 'b-older']);
    });
  });
});

/**
 * 把运行记录流弄成**中段损坏**（第一行垃圾、第二行正常）——`EventStore` 唯一不容忍的
 * 那一种。必须在这条流被碰过之前铺：`loadStream` 的结果缓存在 store 上。
 */
async function corruptRuns(host: ToposHost, taskId: string): Promise<void> {
  const dir = path.join(host.process.home, ...automationRunsDirSegments(host.userId), taskId);
  await mkdir(dir, { recursive: true });
  const good = JSON.stringify({
    seq: 2,
    value: { taskId, windowKey: 'sched.v1:x:1', at: T0, status: 'claimed', task: TASK },
  });
  await writeFile(path.join(dir, 'events-00000.jsonl'), `{ 这不是 JSON\n${good}\n`, 'utf8');
}

describe('清单上那个运行记录数', () => {
  /**
   * **它是"几条记录"，不是"跑过几次"——这条用例把那个语义钉死。**
   *
   * 一次成功的触发在盘上留**两条**：派发前 `claimRun` 一条 `claimed`，落地后
   * `appendRun` 一条 `succeeded`（`automation/outcome.ts` 亲口写着"同一个窗口上先后
   * 两条正是它该有的样子"）。此前界面把这个数说成「2 次运行」，而它只跑过一次、
   * 包里也只有一段对话——一句会被用户当场戳穿的假话。
   *
   * 只塞一条记录的用例在两种语义下都成立，钉不住任何东西，所以这里塞的是**真实的
   * 那一对**。
   */
  it('一次成功的触发留下两条记录，这个数就是 2', async () => {
    await withHost(async (host) => {
      const store = automationStoreFor(host);
      await store.writeTask(TASK);
      const windowKey = `sched.v1:${TASK.taskId}:${String(T0)}`;
      await store.claimRun({ task: TASK, windowKey, status: 'claimed' });
      await store.appendRun({ task: TASK, windowKey, status: 'succeeded' });

      const targets = await collectDiagnosticsTargets(host);

      expect(targets.tasks.find((one) => one.taskId === TASK.taskId)?.runCount).toBe(2);
    });
  });

  /**
   * **数不出来时那一格缺席，不退回 0。**
   *
   * 0 在界面上被渲染成「尚无运行记录」——一句肯定的假话。而 `lastSeq` 真会抛的那条路
   * 是运行记录**中段**损坏，也就是说：**最该被导出的那条任务**会显示成"没什么可带的"，
   * 用户据此不勾它。
   */
  it('运行记录数不出来时那一格缺席，而任务本身照样列得出来', async () => {
    await withHost(async (host) => {
      await automationStoreFor(host).writeTask(TASK);
      await corruptRuns(host, TASK.taskId);

      const targets = await collectDiagnosticsTargets(host);

      const row = targets.tasks.find((one) => one.taskId === TASK.taskId);
      expect(row?.runCount).toBeUndefined();
      // 数不出来不影响它被勾中、被导出——那才是这条任务此刻最需要的。
      expect(row?.name).toBe(TASK.name);
    });
  });
});

describe('摘要那一道 typeof 防御', () => {
  /**
   * **盘上一条 `text` 不是字符串的 `user.message`。**
   *
   * 解码不校验载荷（手改过、或半行截断后拼回来的都会长成这样）。少了那道 `typeof`，
   * `.slice` 会抛 `TypeError`，被外面那个 catch 吞成"这条没有标题"——一个与"整份
   * 日志读不出来"完全同形、却指向另一回事的结局。挡住之后它只是"这一条不算标题"，
   * 接着往下找。
   */
  it('它不算标题，而且不吃掉后面那句真的用户消息', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      await writeSession(host, 'w1', 's-bad-text', [
        { type: 'user.message', text: null },
        { type: 'user.message', text: '这一句才是标题' },
      ] as unknown as readonly SessionEvent[]);

      const targets = await collectDiagnosticsTargets(host);

      expect(targets.sessions.find((one) => one.sessionId === 's-bad-text')?.title).toBe(
        '这一句才是标题',
      );
    });
  });
});
