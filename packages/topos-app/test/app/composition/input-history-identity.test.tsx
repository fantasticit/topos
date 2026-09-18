/**
 * **流式输出期间，输入框的历史不换身份。**
 *
 * 编辑器在历史换身份时把「浏览到第几条」清零。转录的行在流式输出时每个 delta 都换；
 * 历史跟着换的话，模型一边输出，用户按上键就一直停在最新那条、翻不上去。
 */
import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';

import { useInputHistory } from '@/app/composition/use-root-derivations.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

const USER: GuiRow = { id: 'u', kind: 'text', role: 'user', frozen: true, seq: 1, text: '跑测试' };

function answer(text: string): GuiRow {
  return { id: 'a', kind: 'text', role: 'assistant', frozen: false, seq: 2, text };
}

it('只有助手在输出时，历史还是同一份', () => {
  const { result, rerender } = renderHook(({ rows }) => useInputHistory(rows), {
    initialProps: { rows: [USER, answer('好')] as readonly GuiRow[] },
  });
  const first = result.current;
  rerender({ rows: [USER, answer('好的')] });
  expect(result.current).toBe(first);
});

it('用户又说了一句，历史换新的一份', () => {
  const { result, rerender } = renderHook(({ rows }) => useInputHistory(rows), {
    initialProps: { rows: [USER] as readonly GuiRow[] },
  });
  rerender({ rows: [USER, { ...USER, id: 'u2', text: '再看看' }] });
  expect(result.current).toEqual(['跑测试', '再看看']);
});
