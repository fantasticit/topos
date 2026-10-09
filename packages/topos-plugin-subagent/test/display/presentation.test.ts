/**
 * 子代理卡的描述符规则（硬切 C5）。措辞与版式逐条沿用迁移前界面的子代理卡，这里断的是
 * **描述符的结构**，不是 DOM：平台怎么画由 App 的通用渲染契约守。
 */
import { describe, expect, it } from 'vitest';

import { historyCardOf, liveCardOf, summaryLineOf } from '@/presentation';

const RUNNING = {
  id: 'sub-1',
  title: '课题研究员',
  expert: 'researcher',
  status: 'running' as const,
  task: '调研竞品定价',
  childSessionId: 'parent--sub-sub-1',
};

describe('实时卡', () => {
  it('跑着：标题是称呼、身份章取专家、摘要与正文是任务；任务只有一行时不给展开', () => {
    const card = liveCardOf(RUNNING);

    expect(card).toMatchObject({
      title: '课题研究员',
      avatar: { seed: 'researcher' },
      tag: '子代理',
      state: '运行中',
      summary: '调研竞品定价',
      key: 'sub-1',
      initiallyExpanded: true,
      correlation: { key: 'sub-1' },
      activity: { kindLabel: '子代理', status: 'running', statusLabel: '运行中' },
    });
    // 正文与标题栏那一行逐字相同：只剩执行记录入口（它不进折叠区）。
    expect(card.blocks?.map((block) => block.kind)).toEqual(['derived-session']);
  });

  it('多行任务：摘要只取首行，正文给全文（markdown）', () => {
    const card = liveCardOf({ ...RUNNING, task: '第一行\n第二行' });

    expect(card.summary).toBe('第一行');
    expect(card.blocks?.[0]).toEqual({ kind: 'text', text: '第一行\n第二行', format: 'markdown' });
  });

  it('摘要超过 80 字截断并以省略号收尾', () => {
    expect(summaryLineOf('长'.repeat(81))).toBe(`${'长'.repeat(79)}…`);
    expect(summaryLineOf('长'.repeat(80))).toBe('长'.repeat(80));
    expect(summaryLineOf('  \n第二行')).toBeUndefined();
  });

  it('收尾：结论接替任务；状态、徽章闭集与收起各就各位', () => {
    const done = liveCardOf({ ...RUNNING, status: 'completed', conclusion: '结论：30 秒。' });
    const stopped = liveCardOf({ ...RUNNING, status: 'interrupted', conclusion: '' });

    expect(done).toMatchObject({
      state: '已完成',
      summary: '结论：30 秒。',
      initiallyExpanded: false,
      activity: { status: 'done', statusLabel: '已完成' },
    });
    // 被叫停不是失败：徽章是「已停止」那一档；空结论不盖掉任务。
    expect(stopped).toMatchObject({
      state: '已中断',
      summary: '调研竞品定价',
      activity: { status: 'stopped' },
    });
    expect(liveCardOf({ ...RUNNING, status: 'failed' }).activity?.status).toBe('failed');
  });

  it('有收场原因时原因排在最前，正文照摆（哪怕与摘要相同）', () => {
    const card = liveCardOf({ ...RUNNING, status: 'failed', reason: '超出预算' });

    expect(card.blocks).toEqual([
      { kind: 'text', text: '超出预算', format: 'callout' },
      { kind: 'text', text: '调研竞品定价', format: 'markdown' },
      {
        kind: 'derived-session',
        sessionId: 'parent--sub-sub-1',
        label: '查看执行记录',
        title: '子代理执行记录',
        subject: '该子代理',
        settled: true,
      },
    ]);
    // 空原因不摆：那是「上游明确无可奉告」，摆一个空框比不摆更糟。
    expect(liveCardOf({ ...RUNNING, status: 'failed', reason: '' }).blocks).toHaveLength(1);
  });

  it('派出它的那次调用被吸收；没起来就收尾（没有任务）时标题栏不摆摘要', () => {
    expect(liveCardOf({ ...RUNNING, dispatchCallId: 'c1' }).absorbsToolCallId).toBe('c1');
    const orphan = liveCardOf({
      id: 'sub-2',
      title: 'scout',
      expert: 'scout',
      status: 'failed',
      reason: '没有这个专家',
    });
    expect(orphan.summary).toBeUndefined();
    expect(orphan.absorbsToolCallId).toBeUndefined();
  });

  it('没点专家：标题退到类别词、不再摆同一个词的标签，身份章退到无名那一档', () => {
    const card = liveCardOf({ ...RUNNING, title: undefined, expert: undefined });

    expect(card.title).toBe('子代理');
    expect(card.tag).toBeUndefined();
    expect(card.avatar).toBeUndefined();
    expect([card.icon, card.tone]).toEqual(['bot', 'blue']);
  });
});

describe('历史卡', () => {
  it('卡级状态按终态取闭集值（色调与实时卡一致），被叫停是「已停止」不是失败', () => {
    const base = { id: 'sub-1', title: '课题研究员', expert: 'researcher', text: '报告' };
    expect(
      (['completed', 'failed', 'interrupted'] as const).map(
        (status) => historyCardOf({ ...base, status }).status,
      ),
    ).toEqual(['done', 'failed', 'stopped']);
  });

  it('只摆日志里记着的：名字、终态、全文与执行记录入口；不摆摘要、不带活动摘要', () => {
    const card = historyCardOf({
      id: 'sub-1',
      title: '课题研究员',
      expert: 'researcher',
      status: 'failed',
      childSessionId: 'parent--sub-sub-1',
      text: '子代理 #sub-1 失败，以下是它的报告：',
    });

    expect(card).toEqual({
      title: '课题研究员',
      avatar: { seed: 'researcher' },
      tag: '子代理',
      state: '失败',
      status: 'failed',
      key: 'sub-1',
      initiallyExpanded: false,
      blocks: [
        { kind: 'text', text: '子代理 #sub-1 失败，以下是它的报告：', format: 'markdown' },
        {
          kind: 'derived-session',
          sessionId: 'parent--sub-sub-1',
          label: '查看执行记录',
          title: '子代理执行记录',
          subject: '该子代理',
          settled: true,
        },
      ],
    });
  });
});
