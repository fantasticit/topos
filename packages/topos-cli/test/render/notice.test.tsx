/**
 * 瞬时区的通知（tasks 3.2c）。
 *
 * 归属那四件事在 `session-model.test.ts` 与 `repl-app.test.tsx` 里验；这里只验
 * **形态**那一条：一条通知就是一行。它值得单独有用例，因为实测里出问题的正是这条
 * ——那句两百来字的补零提醒在八十列的终端上占掉八行，糊在模型的回答中间。
 */
import { describe, expect, it } from 'vitest';
import { render } from 'ink-testing-library';

import { NoticePanel, noticeLine } from '@/render/notice.js';
import type { TransientNotice } from '@/render/types.js';

function notice(overrides: Partial<TransientNotice> = {}): TransientNotice {
  return {
    key: 'k',
    level: 'warn',
    text: '端点没有回传用量里的 cacheWriteTokens，本次按 0 记账。',
    code: 'USAGE_FILLED',
    ...overrides,
  };
}

describe('一条通知压成一行', () => {
  it('正文里的换行与连续空白压成单个空格', () => {
    const line = noticeLine(notice({ text: '第一句。\n第二句。\n\n  第三句。', code: undefined }));

    expect(line).toBe('第一句。 第二句。 第三句。');
  });

  it('码附在末尾——它是给人去搜、给程序去认的', () => {
    expect(noticeLine(notice({ text: '正文' }))).toBe('正文 [USAGE_FILLED]');
  });

  it('没有码（或码是空串）时不留一对空方括号', () => {
    expect(noticeLine(notice({ text: '正文', code: undefined }))).toBe('正文');
    expect(noticeLine(notice({ text: '正文', code: '' }))).toBe('正文');
  });
});

describe('面板本身', () => {
  it('两条通知就是两行，一条不多', () => {
    const view = render(
      <NoticePanel
        notices={[notice({ key: 'a', text: '甲' }), notice({ key: 'b', text: '乙' })]}
        ascii={true}
      />,
    );
    const lines = (view.lastFrame() ?? '').split('\n').filter((line) => line.trim() !== '');
    view.unmount();

    expect(lines).toHaveLength(2);
  });

  it('一条都没有时整个不占地方——空盒子在 ink 里照样吃掉一行', () => {
    const view = render(<NoticePanel notices={[]} ascii={true} />);
    const frame = view.lastFrame() ?? '';
    view.unmount();

    expect(frame).toBe('');
  });
});
