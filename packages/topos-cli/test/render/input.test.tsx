/**
 * 常驻输入区的键位（tasks 3.1）。
 *
 * 键位映射抽成了纯函数，因此绝大多数用例不必渲染整棵树；"按键真的接上了"
 * 那一半在 `repl-app.test.tsx` 里以真渲染验。
 *
 * 本文件唯一的重点是那条判据：**粘贴与敲键靠一次回调里来了几个字符分辨**
 * （ink 6 没有 `usePaste`）。它对回车尤其要紧——粘贴进来的换行必须进正文，
 * 单独敲下的回车才是提交。判错的两种下场都很难看：多行内容被截成一行发出去，
 * 或者回车永远提交不了。
 */
import { describe, expect, it } from 'vitest';
import { render } from 'ink-testing-library';

import { DRAFT_LIMIT, ReplInput, applyInputKey, draftLine } from '@/render/input.js';

const NONE = { return: false, backspace: false, delete: false, ctrl: false };

describe('敲键', () => {
  it('普通字符追加到草稿末尾', () => {
    expect(applyInputKey('已有', '字', NONE)).toEqual({ draft: '已有字' });
  });

  it('回车提交当前草稿，并把草稿清空', () => {
    expect(applyInputKey('说的话', '\r', { ...NONE, return: true })).toEqual({
      submit: '说的话',
      draft: '',
    });
  });

  it('空草稿上的回车也提交——"空行不起运行"由循环层决定，不由输入框吞掉', () => {
    expect(applyInputKey('', '\r', { ...NONE, return: true })).toMatchObject({ submit: '' });
  });

  it('退格删一个字符，且按字符删而不是按码元——删一次中文不该留下半个', () => {
    expect(applyInputKey('中文字', '', { ...NONE, backspace: true })).toEqual({ draft: '中文' });
    expect(applyInputKey('a😀', '', { ...NONE, delete: true })).toEqual({ draft: 'a' });
  });

  it('带 Ctrl 的按键一律不落进草稿——它们是给上层的', () => {
    expect(applyInputKey('草稿', 'c', { ...NONE, ctrl: true })).toEqual({});
    expect(applyInputKey('草稿', 'o', { ...NONE, ctrl: true })).toEqual({});
  });

  it('空输入不改变任何东西（方向键之类被 ink 抹成空串）', () => {
    expect(applyInputKey('草稿', '', NONE)).toEqual({});
  });
});

describe('粘贴', () => {
  it('多行粘贴进正文，换行原样保留，而不是被当成提交', () => {
    const result = applyInputKey('', '第一行\n第二行', NONE);

    expect(result.submit).toBeUndefined();
    expect(result.draft).toBe('第一行\n第二行');
  });

  it('粘贴里的 CRLF 与 CR 都归一成 \\n——不然 Windows 上复制来的文本会多出控制字符', () => {
    expect(applyInputKey('', '一\r\n二\r三', NONE).draft).toBe('一\n二\n三');
  });

  it('粘贴时即便带着回车标记也不提交：它一次来了多个字符，那必然是粘贴', () => {
    expect(applyInputKey('', 'a\rb', { ...NONE, return: true }).submit).toBeUndefined();
  });

  it('超长粘贴被截到上限而不是把界面撑垮', () => {
    const huge = 'x'.repeat(DRAFT_LIMIT * 2);

    expect(applyInputKey('', huge, NONE).draft).toHaveLength(DRAFT_LIMIT);
  });
});

describe('草稿的可读形态', () => {
  it('空草稿：块光标 + 占位——命令的发现性靠界面', () => {
    expect(draftLine('', '说点什么', true)).toBe('|说点什么');
  });

  it('非空草稿末尾画一个光标', () => {
    expect(draftLine('话', '占位', true)).toBe('话|');
  });

  it('多行草稿压成一行显示：输入框长高会把状态栏顶出屏幕', () => {
    expect(draftLine('一\n二', '占位', true)).toBe('一\\n二|');
  });
});

describe('接上按键之后', () => {
  it('输入框交出按键时草稿仍在——它只是不收键，不是被卸载', async () => {
    const submitted: string[] = [];
    const view = render(
      <ReplInput ascii={true} onSubmit={(t) => submitted.push(t)} active={true} />,
    );

    view.stdin.write('打了一半');
    await new Promise<void>((resolve) => setTimeout(resolve, 80));
    view.rerender(<ReplInput ascii={true} onSubmit={(t) => submitted.push(t)} active={false} />);
    view.stdin.write('这时候按的键不作数');
    await new Promise<void>((resolve) => setTimeout(resolve, 80));

    expect(view.lastFrame() ?? '').toContain('打了一半');
    expect(view.lastFrame() ?? '').not.toContain('不作数');
    view.unmount();
  });

  it('空闲时输入框仍显示占位与引导符；草稿用深色字', async () => {
    const view = render(<ReplInput ascii={true} onSubmit={() => undefined} />);
    expect(view.lastFrame() ?? '').toContain('>');
    expect(view.lastFrame() ?? '').toContain('说点什么');

    view.stdin.write('跟进一句');
    await new Promise<void>((resolve) => setTimeout(resolve, 80));
    expect(view.lastFrame() ?? '').toContain('跟进一句');
    view.unmount();
  });
});
