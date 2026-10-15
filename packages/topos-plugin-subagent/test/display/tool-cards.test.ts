/**
 * 派出 / 等待两张工具卡的**同键吸收卡**（S-APP-18b，design §23.17）：摘要逐字沿用迁移前平台摘要表的
 * 写法，外观取工具 manifest 的同一份身份，正文先是派出时的入参、再是工具结果；称呼解析不出时不发卡。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { SUBAGENT_START_TOOL, SUBAGENT_WAIT_TOOL } from '@/tools';
import { TOOL_CARD_IDENTITY, toolCardDisplayOf } from '@/tool-cards';

const START_INPUT = { expert: 'researcher', task: '调研三家供应商的发布节奏\n只看公开资料' };

describe('派出卡', () => {
  it('摘要是「称呼 · 任务首行」，正文先入参后结果，同键吸收那次调用，缺省收起', () => {
    const card = toolCardDisplayOf({
      callId: 'c1',
      name: SUBAGENT_START_TOOL,
      input: START_INPUT,
      output: '已起子代理 #s-1。',
      titleOf: (expert) => (expert === 'researcher' ? '课题研究员' : undefined),
    });

    expect(card).toEqual({
      ...TOOL_CARD_IDENTITY[SUBAGENT_START_TOOL],
      key: 'tool:c1',
      absorbsToolCallId: 'c1',
      summary: '课题研究员 · 调研三家供应商的发布节奏',
      initiallyExpanded: false,
      blocks: [
        { kind: 'text', text: JSON.stringify(START_INPUT, null, 2), format: 'plain' },
        { kind: 'text', text: '已起子代理 #s-1。', format: 'plain' },
      ],
    });
  });

  it('摘要截到 80 字；没有专家称呼时不发卡', () => {
    const long = toolCardDisplayOf({
      callId: 'c2',
      name: SUBAGENT_START_TOOL,
      input: { expert: 'e', task: '甲'.repeat(200) },
      output: '',
      titleOf: () => '称呼',
    });
    expect(long?.summary).toHaveLength(80);
    expect(long?.summary?.endsWith('…')).toBe(true);
    expect(long?.blocks).toHaveLength(1);

    expect(
      toolCardDisplayOf({
        callId: 'c3',
        name: SUBAGENT_START_TOOL,
        input: { task: '没点专家' },
        output: 'x',
        titleOf: () => '称呼',
      }),
    ).toBeUndefined();
  });
});

describe('等待卡', () => {
  it('点名时摘要是那一名的称呼，不点名时是「全部」', () => {
    const titleOf = (id: string) => (id === 's-1' ? '课题研究员' : undefined);
    expect(
      toolCardDisplayOf({
        callId: 'w1',
        name: SUBAGENT_WAIT_TOOL,
        input: { id: 's-1' },
        output: '1 个子代理已收尾（s-1）。',
        titleOf,
      })?.summary,
    ).toBe('课题研究员');
    expect(
      toolCardDisplayOf({ callId: 'w2', name: SUBAGENT_WAIT_TOOL, input: {}, output: 'x', titleOf })
        ?.summary,
    ).toBe('全部');
  });

  it('点了一个本插件认不出的标识：称呼解析不出，不发卡（保留原工具卡）', () => {
    expect(
      toolCardDisplayOf({
        callId: 'w3',
        name: SUBAGENT_WAIT_TOOL,
        input: { id: '查无此人' },
        output: 'x',
        titleOf: () => undefined,
      }),
    ).toBeUndefined();
  });

  it('其它工具不发卡', () => {
    expect(
      toolCardDisplayOf({ callId: 'x', name: 'Read', input: {}, output: '', titleOf: () => 't' }),
    ).toBeUndefined();
  });
});

describe('外观与 manifest 同一份', () => {
  it('标题、图标与色调逐字取自 manifest 对这两件工具的声明', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const manifest = JSON.parse(readFileSync(path.resolve(here, '../../package.json'), 'utf8')) as {
      toposPlugin: {
        declares: {
          tools: readonly {
            id: string;
            title: string;
            icon: { name: string };
            presentation: { tone: string };
          }[];
        };
      };
    };
    for (const name of [SUBAGENT_START_TOOL, SUBAGENT_WAIT_TOOL]) {
      const tool = manifest.toposPlugin.declares.tools.find((one) => one.id === name);
      expect(TOOL_CARD_IDENTITY[name]).toEqual({
        title: tool?.title,
        icon: tool?.icon.name,
        tone: tool?.presentation.tone,
      });
    }
  });
});
