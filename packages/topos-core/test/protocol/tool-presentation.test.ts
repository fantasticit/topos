/**
 * 工具调用摘要规格（G2 / U4）。
 *
 * 摘要不是回执里存好的一串字：回执在 `tool.pending` 首帧就发出，那一刻入参还没到。
 * 回执封存的是**规格**，摘要由本文件守的纯函数从**已记录的入参**算出——App 与 CLI
 * 共用这一份，owner 停用后回放仍能重算。
 */
import { describe, expect, it } from 'vitest';

import {
  TOOL_PRESENTATION_RECEIPT_TYPE,
  toolPresentationReceiptOf,
  toolPresentationPendingOf,
  toolSubjectOf,
  type ToolSummarySpec,
} from '@/protocol/tool-presentation';

const SPEC: ToolSummarySpec = { from: 'input', fields: ['alpha', 'beta'] };
const UI = { title: '合成工具', tone: 'cyan', icon: 'fixture' };

function receipt(uiPresentation: unknown): unknown {
  return { type: TOOL_PRESENTATION_RECEIPT_TYPE, callId: 'c1', uiPresentation };
}

describe('toolSubjectOf', () => {
  it('按声明顺序取首个非空字符串字段', () => {
    expect(toolSubjectOf(SPEC, { alpha: '甲', beta: '乙' })).toBe('甲');
    expect(toolSubjectOf(SPEC, { alpha: '  ', beta: '乙' })).toBe('乙');
    expect(toolSubjectOf(SPEC, { alpha: 3, beta: '乙' })).toBe('乙');
  });

  it('只读规格里列出的字段，其余字段一律不看', () => {
    expect(toolSubjectOf(SPEC, { gamma: '丙' })).toBeUndefined();
    expect(toolSubjectOf({ from: 'input', fields: ['beta'] }, { alpha: '甲', beta: '乙' })).toBe(
      '乙',
    );
  });

  it('入参不是对象时给不出摘要', () => {
    expect(toolSubjectOf(SPEC, undefined)).toBeUndefined();
    expect(toolSubjectOf(SPEC, 'alpha')).toBeUndefined();
    expect(toolSubjectOf(SPEC, ['甲'])).toBeUndefined();
  });

  it('平台统一单行化与截断', () => {
    expect(toolSubjectOf(SPEC, { alpha: '  第一行\n第二行' })).toBe('第一行');
    const long = 'x'.repeat(100);
    const subject = toolSubjectOf(SPEC, { alpha: long });
    expect(subject).toHaveLength(80);
    expect(subject?.endsWith('…')).toBe(true);
    expect(toolSubjectOf(SPEC, { alpha: long }, 10)).toHaveLength(10);
    expect(toolSubjectOf(SPEC, { alpha: 'x'.repeat(80) })).toBe('x'.repeat(80));
  });
});

describe('回执里的摘要规格', () => {
  it('合法规格随回执原样保留', () => {
    expect(toolPresentationReceiptOf(receipt({ ...UI, summary: SPEC }))?.uiPresentation).toEqual({
      ...UI,
      summary: SPEC,
    });
  });

  it.each([
    ['来源不是 input', { from: 'output', fields: ['alpha'] }],
    ['字段为空', { from: 'input', fields: [] }],
    ['字段超过四个', { from: 'input', fields: ['a', 'b', 'c', 'd', 'e'] }],
    ['字段不是字符串', { from: 'input', fields: ['a', 1] }],
    ['字段是空串', { from: 'input', fields: [''] }],
    ['字段重复', { from: 'input', fields: ['a', 'a'] }],
    ['不是对象', 'alpha'],
  ])('非法规格（%s）不进入展示，其余身份照常', (_label, summary) => {
    expect(toolPresentationReceiptOf(receipt({ ...UI, summary }))?.uiPresentation).toEqual(UI);
  });

  it('pending 封存的展示同样保留规格', () => {
    const pending = toolPresentationPendingOf({
      type: 'topos.presentation.pending',
      targetDigest: 'd',
      calls: [
        {
          callId: 'c1',
          toolName: 'synthetic_tool',
          owner: '@fixture/owner',
          uiPresentation: { ...UI, summary: SPEC },
          descriptorDigest: 'x',
        },
      ],
    });
    expect(pending?.calls[0]?.uiPresentation.summary).toEqual(SPEC);
  });
});
