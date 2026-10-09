/**
 * 工具卡片得说出**它在对什么下手**。
 *
 * 实测原话：「很多工具提示打不开，比如 派出专家（没写派的什么专家）、任务列表（空的）、
 * 查找文件（没写查什么文件）」。协议里 `tool.started` 一直带着 `input`（原样透传），
 * 是投影从来没看过它——于是一屏卡片全是「派出专家」「任务列表」，一模一样，
 * 点开还是空的。
 *
 * 两个出口分开：**摘要**进标题（一行，短），**入参正文**进折叠区（没有输出时它就是
 * 唯一可看的东西）。
 */
import { describe, expect, it } from 'vitest';

import { pluginEventType } from '@topos/plugin-contract';
import type { ServerFrame } from '@topos/core/protocol';

import {
  toolArgsTextOf,
  toolSummaryOf,
} from '@/features/conversation/model/transcript/tool-input.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import type { TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';

import { FIXTURE_OWNER, pluginFrameOf } from '../../../../fixtures/plugin-activity.js';
import { expertIdentityOf } from '@/shared/lib/agent-identity.js';

/**
 * 派出 / 等待那两件工具的摘要是硬切遗留的**过渡项**（见 `tool-input.ts` 文件头，待裁决），
 * 名字只在这里出现一次；裁决落地、摘要搬进 owner 的声明式规格时，连同这两个常量一起删掉。
 */
const DISPATCH_TOOL = 'subagent_start';
const AWAIT_TOOL = 'subagent_wait';

describe('工具入参摘要', () => {
  it('派出专家报出专家名与任务', () => {
    expect(toolSummaryOf(DISPATCH_TOOL, { expert: '审查员', task: '核对协议版本闸门' })).toBe(
      '审查员 · 核对协议版本闸门',
    );
  });

  it('按名字找文件报出模式，带目录时一并报', () => {
    expect(toolSummaryOf('Glob', { pattern: '**/*.ts' })).toBe('**/*.ts');
    expect(toolSummaryOf('Glob', { pattern: '*.md', path: 'docs' })).toBe('docs · *.md');
  });

  it('读写编辑报出路径，命令报出命令首行', () => {
    expect(toolSummaryOf('Read', { path: 'src/a.ts' })).toBe('src/a.ts');
    expect(toolSummaryOf('Bash', { command: 'pnpm test\n# 第二行' })).toBe('pnpm test');
  });

  it('向用户提问报出第一段，同时兼容旧字符串入参', () => {
    expect(toolSummaryOf('ask_user', { prompt: ['第一段', '第二段'] })).toBe('第一段');
    expect(toolSummaryOf('ask_user', { prompt: '旧版问题' })).toBe('旧版问题');
  });

  /** 插件工具的摘要由 owner 在 manifest 里声明规格（G2 U4），平台这张表不认识它们。 */
  it('插件自带的工具不在平台的摘要表里', () => {
    expect(
      toolSummaryOf('work_create', { items: [{ title: 'a' }, { title: 'b' }] }),
    ).toBeUndefined();
    expect(toolSummaryOf('work_update', { id: 'w-7', status: 'done' })).toBeUndefined();
  });

  it('认不出的工具不硬造摘要', () => {
    expect(toolSummaryOf('未知工具', { a: 1 })).toBeUndefined();
    expect(toolSummaryOf('Glob', undefined)).toBeUndefined();
    expect(toolSummaryOf('Glob', { pattern: '' })).toBeUndefined();
  });
});

/**
 * 标识是**写给模型看的**，摆在标题栏里等于让用户读接口。
 *
 * 实测原话：「界面渲染的是 id，不是名称」——屏幕上是「等待专家
 * 1391874d-6d2c-492a-b09e-f47ecf18f77a」。专家名在派出那一刻就有，转录里在，只是摘要没去查。
 */
describe('摘要把标识换成名字', () => {
  const lookup = {
    expertName: (id: string) => (id === '1391874d' ? 'researcher' : undefined),
  };

  /*
   * 原先只断言到「uuid → `researcher`」就收手了，而 `researcher` **仍然是标识**：
   * 同一屏上同键那张插件卡按身份章显示「调研员」，这张工具卡
   * 显示 `researcher`——同一位专家两个名字，后一个还是写给模型看的。回查之后再翻一次。
   */
  it('等待报出专家的称呼，既不是 uuid 也不是标识', () => {
    const label = expertIdentityOf('researcher').label;

    expect(label).not.toBe('researcher');
    expect(toolSummaryOf(AWAIT_TOOL, { id: '1391874d' }, lookup)).toBe(label);
  });

  it('查不到名字就退回标识，不硬造', () => {
    expect(toolSummaryOf(AWAIT_TOOL, { id: '查无此人' }, lookup)).toBe('查无此人');
  });
});

/**
 * 摘要必须**接到转录上**，否则名字查了等于没查：单测只能证明「给了查询函数它会用」。回查找的是
 * `viewKey` 与入参标识相同的那张插件卡，取它的身份章种子；夹具是中性合成 owner。
 */
describe('工具行摘要接到转录', () => {
  const ID = '1391874d-6d2c-492a-b09e-f47ecf18f77a';

  function frame(seq: number, event: object): ServerFrame {
    return { v: 2, runId: 'r', seq, ts: seq, kind: 'event', event } as unknown as ServerFrame;
  }

  function cardFrame(seq: number): ServerFrame {
    return pluginFrameOf(seq, pluginEventType(FIXTURE_OWNER, 'card'), {
      title: '合成卡片',
      key: ID,
      avatar: { seed: 'researcher' },
    });
  }

  function awaitFrame(seq: number, callId: string, id: string): ServerFrame {
    return frame(seq, { type: 'tool.started', callId, name: AWAIT_TOOL, input: { id } });
  }

  function summaryOf(state: TranscriptState, callId: string): string | undefined {
    return state.rows.find((row) => row.kind === 'tool' && row.callId === callId)?.summary;
  }

  it('同键插件卡在：摘要是种子的称呼，既不是 uuid 也不是标识', () => {
    const state = [cardFrame(1), awaitFrame(2, 'c2', ID)].reduce(applyFrame, emptyTranscript());

    expect(expertIdentityOf('researcher').label).not.toBe('researcher');
    expect(summaryOf(state, 'c2')).toBe(expertIdentityOf('researcher').label);
  });

  it('那张卡还没到就退回标识，不空着也不硬造', () => {
    const state = applyFrame(emptyTranscript(), awaitFrame(1, 'c3', '还没建出来'));

    expect(summaryOf(state, 'c3')).toBe('还没建出来');
  });
});

describe('入参正文', () => {
  it('摘要不铺满标题栏：超长的截断', () => {
    const summary = toolSummaryOf(DISPATCH_TOOL, { expert: 'e', task: '甲'.repeat(200) });

    expect((summary ?? '').length).toBeLessThanOrEqual(80);
  });

  it('入参正文是可读的 JSON，且有上限', () => {
    const text = toolArgsTextOf({ pattern: '**/*.ts', path: 'src' });

    expect(text).toContain('"pattern"');
    expect(text.split('\n').length).toBeGreaterThan(1);
    expect(toolArgsTextOf({ blob: 'x'.repeat(10_000) }).length).toBeLessThanOrEqual(2_000);
  });

  it('没有入参就没有正文', () => {
    expect(toolArgsTextOf(undefined)).toBe('');
    expect(toolArgsTextOf({})).toBe('');
  });
});
