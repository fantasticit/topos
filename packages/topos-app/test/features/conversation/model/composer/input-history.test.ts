/**
 * **输入框的历史：上下键翻用户在这条会话里说过的话。**
 *
 * 规格在 `openspec/changes/topos-composer-input-history`。这一层是纯函数：从转录里取出
 * 历史，以及上下键的浏览状态怎么走。编辑器那一层只负责「光标在不在首行 / 末行」和
 * 把结果写进去。
 */
import { describe, expect, it } from 'vitest';

import {
  inputHistoryOf,
  failedInputOf,
  stepInputHistory,
  type InputHistoryCursor,
} from '@/features/conversation/model/composer/input-history.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

function user(id: string, text: string): GuiRow {
  return { id, kind: 'text', role: 'user', frozen: true, seq: 1, text };
}

describe('inputHistoryOf', () => {
  it('按时间先后取出用户说过的话，助手的不算', () => {
    const rows: GuiRow[] = [
      user('u1', '第一句'),
      { id: 'a1', kind: 'text', role: 'assistant', frozen: true, seq: 2, text: '回答' },
      user('u2', '第二句 @expert{researcher}'),
    ];
    expect(inputHistoryOf(rows)).toEqual(['第一句', '第二句 @expert{researcher}']);
  });

  it('空白的不算，连着重复的只留一条', () => {
    expect(
      inputHistoryOf([user('1', '好'), user('2', '  '), user('3', '好'), user('4', '再来')]),
    ).toEqual(['好', '再来']);
  });
});

it('用宿主失败回执的用户帧标识恢复指令，避免误取前一轮', () => {
  const input = { ...user('u1', '原始指令'), runId: 'user-r1' };
  const outcome: GuiRow = {
    id: 'finished',
    kind: 'notice',
    seq: 2,
    frozen: true,
    runId: 'r1',
    runStatus: 'error',
  };
  expect(failedInputOf([input, outcome], 'user-r1')).toBe(input.text);
  expect(failedInputOf([input, outcome], 'user-r1', '队列改写后的指令')).toBe('队列改写后的指令');
  expect(failedInputOf([input, outcome], 'user-r2', '无对应转录')).toBeUndefined();
  expect(failedInputOf([input, outcome], undefined)).toBeUndefined();
});

describe('stepInputHistory', () => {
  const HISTORY = ['第一句', '第二句', '第三句'];
  const IDLE: InputHistoryCursor = { index: undefined, draft: '' };

  it('上：从最新的一条开始往前翻，第一次按下时记住草稿', () => {
    const first = stepInputHistory(HISTORY, IDLE, 'up', '写了一半');
    expect(first).toEqual({ cursor: { index: 2, draft: '写了一半' }, text: '第三句' });
    const second = stepInputHistory(HISTORY, first!.cursor, 'up', '第三句');
    expect(second).toEqual({ cursor: { index: 1, draft: '写了一半' }, text: '第二句' });
  });

  it('上：翻到最早那条就停住，不回绕', () => {
    expect(stepInputHistory(HISTORY, { index: 0, draft: '' }, 'up', '第一句')).toBeUndefined();
  });

  it('下：往新的翻，越过最新一条时恢复草稿并退出浏览', () => {
    const cursor = { index: 1, draft: '写了一半' };
    const newer = stepInputHistory(HISTORY, cursor, 'down', '第二句');
    expect(newer).toEqual({ cursor: { index: 2, draft: '写了一半' }, text: '第三句' });
    expect(stepInputHistory(HISTORY, newer!.cursor, 'down', '第三句')).toEqual({
      cursor: IDLE,
      text: '写了一半',
    });
  });

  it('下：没在浏览时不接管（交还给编辑器移动光标）', () => {
    expect(stepInputHistory(HISTORY, IDLE, 'down', '')).toBeUndefined();
  });

  it('没有历史时上键也不接管', () => {
    expect(stepInputHistory([], IDLE, 'up', '')).toBeUndefined();
  });
});
