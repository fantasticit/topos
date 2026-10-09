/**
 * 报告投递语义（`topos-subagent` §3）。
 *
 * 这里断言的是**结构性质**，不是文案：完成时父代理有没有被打断、入库的报告在下一次
 * 自然读取时看不看得见、进父代理上下文的文本是不是逐字写在事件里、子代理的中间过程
 * 有没有漏进来。渲染措辞随时可改，改了这些用例不该红——红的必须是行为退化。
 *
 * 用真会话日志（临时目录 + `createLocalEventStore`）而不是内存假货：序号发放、跨批次
 * 读取、以及"从日志重放出同一段历史"都是被测行为的一部分，假货会把它们一起假掉。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

/*
 * 报告事件写入时内联封存模型投影，下面那些 `deriveMessages` 断言**不装任何投影器**照样成立
 * ——「owner 不在也进模型」本身就是被测行为的一部分。
 */

import { deriveMessages } from '@core/session/derive';
import { openSessionLog, type SessionLog } from '@core/session/log';
import type { SessionEvent } from '@core/session/types';
import { createLocalEventStore } from '@core/store/local/event-store';
import {
  createReportInbox,
  deliverPendingReports,
  renderSubagentReport,
  type ReportDeliveryPort,
} from '@/report';
import type { SubagentReport } from '@/types';

import { reportsIn } from './support/cards';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** 开一份落在临时目录里的真会话日志。 */
async function openTempSession(sessionId: string): Promise<SessionLog> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-subagent-report-'));
  roots.push(root);
  return openSessionLog({ store: createLocalEventStore<SessionEvent>({ root }), sessionId });
}

/** 父代理已经跑了两轮的一段历史。报告要挤进去的正是这条流。 */
async function seedParent(log: SessionLog): Promise<void> {
  await log.append([
    { type: 'session.started', sessionId: log.sessionId },
    { type: 'system.prompt', text: '你是 Topos。' },
    { type: 'user.message', text: '查清楚这个仓库的构建方式' },
    { type: 'assistant.message', text: '我派一个子代理去查。' },
  ]);
}

function report(id: string, patch: Partial<SubagentReport> = {}): SubagentReport {
  return { id, status: 'completed', summary: `结论 ${id}`, ...patch };
}

/** 父代理"下一次自然读取"看到的那段历史。 */
async function parentHistory(log: SessionLog): Promise<ReturnType<typeof deriveMessages>> {
  return deriveMessages(log.sessionId, await log.records());
}

/** 历史里的全部文本，用来做"一条中间内容都没有"的整体扫描。 */
function allText(history: ReturnType<typeof deriveMessages>): string {
  return history.messages
    .flatMap((message) => message.content)
    .map((block) => (block.kind === 'text' ? block.text : JSON.stringify(block)))
    .join('\n');
}

function injectedEvents(records: readonly { value: SessionEvent }[]) {
  return reportsIn(records.map((record) => record.value));
}

describe('subagent/report 一律静默', () => {
  it('若干子代理相近时间完成，父代理一次都不被打断', async () => {
    const log = await openTempSession('parent-1');
    await seedParent(log);
    const before = await log.lastSeq();
    const inbox = createReportInbox();

    // 五个子代理"同时"完成。
    await Promise.all(
      ['a', 'b', 'c', 'd', 'e'].map(async (id) => {
        inbox.submit(report(id));
      }),
    );

    /*
     * 父代理的上下文在此刻**没有多出任何东西**：静默不只是"不喊人"，更是
     * "完成的那一刻不往父代理的流里写"。写了就等于在它一轮的中间插话。
     *
     * 判据从前还有一条"一次唤醒回调都没触发"，随 `onWake` 一起删了——那个回调
     * 从来没有生产者，断言它没被调用等于断言一段没人走的路没被走过。
     */
    expect(await log.lastSeq()).toBe(before);
    expect(inbox.pending()).toHaveLength(5);
  });
});

describe('subagent/report 静默不等于丢弃', () => {
  it('完成 → 父代理下一步 → 看见了', async () => {
    const log = await openTempSession('parent-2');
    await seedParent(log);
    const inbox = createReportInbox();
    inbox.submit(report('sub-1', { summary: '构建用 pnpm + turbo，入口在 packages/*。' }));

    // 父代理的下一步：投递挂起的报告，然后照常读自己的历史。
    const result = await deliverPendingReports({ log, inbox, parentSessionId: log.sessionId });
    const history = await parentHistory(log);

    expect(result.delivered.map((one) => one.id)).toEqual(['sub-1']);
    expect(allText(history)).toContain('构建用 pnpm + turbo，入口在 packages/*。');
    expect(inbox.pending()).toEqual([]);
  });

  it('已投递的报告不会在再下一步重复出现', async () => {
    const log = await openTempSession('parent-3');
    await seedParent(log);
    const inbox = createReportInbox();
    inbox.submit(report('sub-1'));

    await deliverPendingReports({ log, inbox, parentSessionId: log.sessionId });
    const afterFirst = await log.lastSeq();
    const second = await deliverPendingReports({ log, inbox, parentSessionId: log.sessionId });

    expect(second.delivered).toEqual([]);
    // 没有新记录，也没有一条"当前没有报告"的空事件。
    expect(await log.lastSeq()).toBe(afterFirst);
  });

  it('落盘失败时报告仍然在队列里——宁可下一步重发，也不静默吞掉', async () => {
    const inbox = createReportInbox();
    inbox.submit(report('sub-1'));
    const broken: ReportDeliveryPort = {
      append() {
        return Promise.reject(new Error('模拟写入故障'));
      },
    };

    await expect(
      deliverPendingReports({ log: broken, inbox, parentSessionId: 'parent-x' }),
    ).rejects.toThrow('模拟写入故障');

    expect(inbox.pending().map((one) => one.id)).toEqual(['sub-1']);
  });

  it('多份报告按完成先后（提交顺序）投递，且一次写入一批', async () => {
    const log = await openTempSession('parent-4');
    await seedParent(log);
    const inbox = createReportInbox();
    const appended: number[] = [];
    const counting: ReportDeliveryPort = {
      async append(events) {
        appended.push(events.length);
        return log.append(events);
      },
    };
    for (const id of ['first', 'second', 'third']) {
      inbox.submit(report(id));
    }

    await deliverPendingReports({ log: counting, inbox, parentSessionId: log.sessionId });

    const texts = injectedEvents(await log.records()).map((one) => one.text);
    expect(texts.map((one) => one.split('\n')[1])).toEqual([
      '结论 first',
      '结论 second',
      '结论 third',
    ]);
    // 一次 append 落三条：三次分别写入等于给并发投递留下交错的机会。
    expect(appended).toEqual([3]);
  });

  it('失败与被中断的报告照样投递，且带得出原因', async () => {
    const log = await openTempSession('parent-5');
    await seedParent(log);
    const inbox = createReportInbox();
    inbox.submit(report('sub-x', { status: 'failed', summary: '', reason: '超出预算' }));
    inbox.submit(
      report('sub-y', { status: 'interrupted', summary: '查到一半', reason: '用户叫停' }),
    );

    await deliverPendingReports({ log, inbox, parentSessionId: log.sessionId });

    const text = allText(await parentHistory(log));
    expect(text).toContain('超出预算');
    expect(text).toContain('用户叫停');
    expect(text).toContain('查到一半');
  });
});

describe('subagent/report 上下文防火墙', () => {
  it('一次性子代理只回结论：它的中间上下文一条都不进父代理历史', async () => {
    const parent = await openTempSession('parent-7');
    await seedParent(parent);
    const child = await openTempSession('sub-7');

    // 子代理自己吭哧吭哧干了很多活——这正是把它隔离出去的理由（输入输出比十比一）。
    await child.append([{ type: 'system.prompt', text: '你是构建考古学家。' }]);
    for (let index = 0; index < 40; index += 1) {
      await child.append([
        {
          type: 'assistant.message',
          text: `中间推理-${index} 我再看一个文件`,
          toolCalls: [{ callId: `c${index}`, name: 'read_file', input: { path: `f${index}.ts` } }],
        },
        {
          type: 'tool.result',
          callId: `c${index}`,
          name: 'read_file',
          output: `中间内容-${index} ${'x'.repeat(200)}`,
        },
      ]);
    }
    const childHistory = deriveMessages(child.sessionId, await child.records());
    expect(childHistory.messages.length).toBeGreaterThan(80);

    const before = await parentHistory(parent);
    const inbox = createReportInbox();
    inbox.submit(report('sub-7', { summary: '构建入口是 packages/topos-core/build.ts。' }));
    await deliverPendingReports({ log: parent, inbox, parentSessionId: parent.sessionId });
    const after = await parentHistory(parent);

    const text = allText(after);
    // 一条中间内容都没有：不是"少了几条"，是一个字都没有。
    expect(text).not.toContain('中间推理-');
    expect(text).not.toContain('中间内容-');
    expect(text).not.toContain('read_file');
    expect(text).not.toContain('你是构建考古学家');
    // 只多出一条消息——多一条就说明有别的东西跟着报告混进来了。
    expect(after.messages).toHaveLength(before.messages.length + 1);
    expect(text).toContain('构建入口是 packages/topos-core/build.ts。');
  });
});

describe('subagent/report 全部文本写在事件里', () => {
  it('包裹说明是事件内容的一部分，从日志重放逐字相同（design §7 推论一）', async () => {
    const log = await openTempSession('parent-8');
    await seedParent(log);
    const one = report('sub-8', { summary: '结论正文' });
    const inbox = createReportInbox();
    inbox.submit(one);

    await deliverPendingReports({ log, inbox, parentSessionId: log.sessionId });

    const records = await log.records();
    const events = injectedEvents(records);
    expect(events).toHaveLength(1);
    const event = events[0];
    if (event === undefined) {
      throw new Error('报告应当落成一条本插件的报告事件');
    }
    const rendered = renderSubagentReport(one);
    // 事件正文 === 渲染结果，且渲染结果**不等于**结论本身：包裹说明确实在事件里，
    // 而不是投影时才拼上去的（拼上去的那一段就是"模型看得见却没被记录"）。
    expect(event.text).toBe(rendered);
    expect(rendered).not.toBe(one.summary);
    expect(rendered).toContain(one.summary);

    const history = deriveMessages(log.sessionId, records);
    const message = history.messages.at(-1);
    expect(message?.content).toEqual([{ kind: 'text', text: rendered }]);
  });

  it('子代理标识落在结构化字段上，不靠解析正文', async () => {
    const log = await openTempSession('parent-9');
    await seedParent(log);
    const inbox = createReportInbox();
    inbox.submit(report('sub-9'));

    await deliverPendingReports({ log, inbox, parentSessionId: log.sessionId });

    const event = injectedEvents(await log.records())[0];
    if (event === undefined) {
      throw new Error('报告应当落成一条本插件的报告事件');
    }
    expect(event.subagentId).toBe('sub-9');
    // 状态也落在结构化字段上：宿主与父代理据它分流，不必去正文里找那几个字。
    expect(event.status).toBe('completed');
  });

  it('渲染是纯函数：同一份报告渲染两次逐字相同', () => {
    const one = report('sub-10', { locator: 'blob:sha256-abc', reason: undefined });

    expect(renderSubagentReport(one)).toBe(renderSubagentReport(one));
  });
});

describe('subagent/report 不自己截断', () => {
  it('超长结论原样进事件——截断归 tools.post-execute 的溢出策略管', async () => {
    const log = await openTempSession('parent-11');
    await seedParent(log);
    const summary = `开头${'长'.repeat(200_000)}结尾`;
    const inbox = createReportInbox();
    inbox.submit(report('sub-11', { summary }));

    await deliverPendingReports({ log, inbox, parentSessionId: log.sessionId });

    const event = injectedEvents(await log.records())[0];
    if (event === undefined) {
      throw new Error('报告应当落成一条本插件的报告事件');
    }
    expect(event.text).toContain(summary);
    expect(event.text).not.toContain('…');
    expect(event.text).not.toContain('...');
  });

  it('已溢出时定位符出现在正文里，父代理取得到完整产出', () => {
    const text = renderSubagentReport(report('sub-12', { locator: 'blob:sha256-deadbeef' }));

    expect(text).toContain('blob:sha256-deadbeef');
  });
});
