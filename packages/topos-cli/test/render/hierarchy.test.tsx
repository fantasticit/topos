/**
 * 对话区视觉层级（render-hierarchy）：守的是**结构**——谁缩进多少——
 * 不断言颜色或固定文案（改符号不该红）。
 */
import { Box, Text } from 'ink';
import { render } from 'ink-testing-library';
import { Children, cloneElement, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { RunFooter } from '@/render/app.js';
import { FrozenArtifactRow } from '@/render/artifact-row.js';
import { LAYOUT } from '@/render/theme.js';
import { FrozenNoteRow, FrozenTextBlock } from '@/render/stream.js';
import { FrozenToolRow } from '@/render/tools.js';
import { FrozenTurnRow } from '@/render/turn.js';

function collectMarginLeft(node: ReactNode, out: number[] = []): number[] {
  if (!isValidElement(node)) {
    return out;
  }
  if (node.type === Box) {
    const marginLeft = (node.props as { marginLeft?: number }).marginLeft;
    if (typeof marginLeft === 'number') {
      out.push(marginLeft);
    }
  }
  const children = (node.props as { children?: ReactNode }).children;
  Children.forEach(children, (child) => {
    collectMarginLeft(child, out);
  });
  return out;
}

function collectMarginTop(node: ReactNode, out: number[] = []): number[] {
  if (!isValidElement(node)) {
    return out;
  }
  if (node.type === Box) {
    const marginTop = (node.props as { marginTop?: number }).marginTop;
    if (typeof marginTop === 'number') {
      out.push(marginTop);
    }
  }
  const children = (node.props as { children?: ReactNode }).children;
  Children.forEach(children, (child) => {
    collectMarginTop(child, out);
  });
  return out;
}

/** 只展开本仓库组件；ink 的 Box/Text 带 hooks，不能当纯函数调用。 */
function expand(node: ReactNode): ReactNode {
  if (!isValidElement(node)) {
    return node;
  }
  if (node.type === Box || node.type === Text) {
    const children = (node.props as { children?: ReactNode }).children;
    if (children === undefined) {
      return node;
    }
    return cloneElement(
      node,
      undefined,
      Children.map(children, (child) => expand(child)),
    );
  }
  if (typeof node.type === 'function') {
    return expand((node.type as (props: unknown) => ReactNode)(node.props));
  }
  return node;
}

function treeOf(element: ReactElement): ReactNode {
  return expand(element);
}

describe('主轴 gutter', () => {
  it('助手正文使用主轴 gutter', () => {
    const tree = treeOf(
      <FrozenTextBlock
        block={{ kind: 'text', channel: 'answer', text: 'hello-axis' }}
        expanded={false}
        ascii={true}
      />,
    );
    expect(collectMarginLeft(tree)).toContain(LAYOUT.gutter);
  });

  it('助手正文相对上一块有上边距——不贴着用户行底色', () => {
    const tree = treeOf(
      <FrozenTextBlock
        block={{ kind: 'text', channel: 'answer', text: 'spaced' }}
        expanded={false}
        ascii={true}
      />,
    );
    expect(collectMarginTop(tree)).toContain(LAYOUT.answerMarginTop);
  });

  it('工具行使用主轴 gutter', () => {
    const tree = treeOf(
      <FrozenToolRow
        tool={{
          kind: 'tool',
          callId: 'c1',
          name: 'tool-axis',
          category: 'exec',
          outcome: 'ok',
          durationMs: 1,
          detail: undefined,
          outputLines: 0,
          outputRecent: [],
        }}
        ascii={true}
      />,
    );
    expect(collectMarginLeft(tree)).toContain(LAYOUT.gutter);
  });

  it('产出行使用主轴 gutter', () => {
    const tree = treeOf(
      <FrozenArtifactRow
        artifact={{
          kind: 'artifact',
          id: 'a1',
          name: 'report.md',
          bytes: 12,
          category: 'file',
          labels: [],
          excerpt: undefined,
        }}
        ascii={true}
      />,
    );
    expect(collectMarginLeft(tree)).toContain(LAYOUT.gutter);
  });
});

const EMPTY_SUMMARY = {
  turns: 1,
  inputTokens: 1,
  outputTokens: 1,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  wallMs: 1,
} as const;

describe('轮次边界', () => {
  it('用户行上边距使用 LAYOUT.userRowMarginTop', () => {
    const tree = treeOf(
      <FrozenTurnRow
        turn={{ kind: 'turn', role: 'prompt', text: 'hi', outcome: undefined, summary: undefined }}
        ascii={true}
      />,
    );
    expect(collectMarginTop(tree)).toContain(LAYOUT.userRowMarginTop);
  });
});

describe('次要行降权', () => {
  it('冻结 note 使用次要 gutter；成功结局与思考不进对话区', () => {
    const note = treeOf(
      <FrozenNoteRow
        note={{ kind: 'note', level: 'warn', text: 'endpoint note', code: 'x' }}
        ascii={true}
      />,
    );
    expect(collectMarginLeft(note)).toContain(LAYOUT.metaGutter);

    const { lastFrame: reasoningFrame } = render(
      <FrozenTextBlock
        block={{ kind: 'text', channel: 'reasoning', text: 'thinking' }}
        expanded={false}
        ascii={true}
      />,
    );
    expect(reasoningFrame() ?? '').not.toContain('思考');

    const { lastFrame: okFrame } = render(
      <FrozenTurnRow
        turn={{
          kind: 'turn',
          role: 'outcome',
          text: '',
          outcome: 'ok',
          summary: EMPTY_SUMMARY,
        }}
        ascii={true}
      />,
    );
    expect(okFrame() ?? '').not.toMatch(/v|运行结束/u);

    const footer = treeOf(
      <RunFooter
        run={{
          kind: 'run-finished',
          outcome: 'error',
          detail: undefined,
          code: undefined,
          summary: { ...EMPTY_SUMMARY, wallMs: 4 },
        }}
        ascii={true}
      />,
    );
    expect(collectMarginLeft(footer)).toContain(LAYOUT.metaGutter);
  });
});

describe('成功结局不进对话区', () => {
  it('成功结局帧为空；失败结局仍有徽章', () => {
    const ok = render(
      <FrozenTurnRow
        turn={{
          kind: 'turn',
          role: 'outcome',
          text: '',
          outcome: 'ok',
          summary: { ...EMPTY_SUMMARY, wallMs: 9 },
        }}
        ascii={true}
      />,
    );
    expect((ok.lastFrame() ?? '').trim()).toBe('');
    ok.unmount();

    const bad = render(
      <FrozenTurnRow
        turn={{
          kind: 'turn',
          role: 'outcome',
          text: '',
          outcome: 'error',
          summary: EMPTY_SUMMARY,
        }}
        ascii={true}
      />,
    );
    expect(bad.lastFrame() ?? '').toMatch(/x|X|出错/u);
    bad.unmount();
  });
});

describe('助手 Markdown', () => {
  it('粗体标记被吃掉，正文仍在帧里', () => {
    const { lastFrame } = render(
      <FrozenTextBlock
        block={{ kind: 'text', channel: 'answer', text: '我会 **文件读写** 与 `out/`' }}
        expanded={false}
        ascii={true}
      />,
    );
    const frame = lastFrame() ?? '';
    expect(frame).toContain('文件读写');
    expect(frame).toContain('out/');
    expect(frame).not.toContain('**');
    expect(frame).not.toContain('`');
  });
});
