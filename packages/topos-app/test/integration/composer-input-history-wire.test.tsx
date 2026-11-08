/**
 * **接线：输入框翻到的，是当前这条会话里用户说过的话。**
 *
 * 编辑器那一层的规则由 `composer-input-history.test.tsx` 钉住；这里钉的是历史真的从
 * 转录一路送到了输入框——漏接一层的话编辑器照样能跑，只是按上键什么都不发生。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

function said(seq: number, message: string) {
  return {
    v: 2,
    runId: `r${String(seq)}`,
    seq,
    ts: seq,
    kind: 'event',
    event: { type: 'notice', level: 'info', code: 'topos.replay.user', message },
  } as never;
}

it('在输入框按 ↑，翻出这条会话里最近说过的那句', async () => {
  const transcript = [
    said(1, '先看看目录结构'),
    said(2, '再把测试跑一遍\n@file{uploads/检查记录.pdf|检查记录.pdf}'),
  ].reduce(applyFrame, emptyTranscript());
  render(
    <App
      bridge={createFakeHost()}
      initial={{ ...initialState(), route: 'transcript', currentSessionId: 's1', workspaceId: 'w' }}
      transcript={transcript}
    />,
  );
  const input = await waitFor(() => {
    const found = document.querySelector<HTMLElement>('[data-composer-input]');
    expect(found).not.toBeNull();
    return found!;
  });
  input.focus();
  const user = userEvent.setup();
  await user.keyboard('{ArrowUp}');
  await waitFor(() => {
    expect(input.textContent).toBe('再把测试跑一遍');
    expect(document.querySelector('[data-role="user"] [data-attachment-card]')).not.toBeNull();
    expect(document.querySelector('[data-composer] [data-attachment-card]')).not.toBeNull();
  });
  await user.keyboard('{ArrowUp}');
  await waitFor(() => {
    expect(input.textContent).toBe('先看看目录结构');
    expect(document.querySelector('[data-composer] [data-attachment-card]')).toBeNull();
  });
});
