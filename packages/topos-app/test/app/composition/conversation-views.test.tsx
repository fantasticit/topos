import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionReplay } from '@topos/core/observability';
import { ConversationViews } from '@/app/composition/ConversationViews.js';

const replay: SessionReplay = { events: 0, runs: [] };

afterEach(cleanup);

describe('当前会话的轨迹视图接线', () => {
  it('能力与回读接口同时存在时显示视图切换，未打开前不读取轨迹', async () => {
    const load = vi.fn(async () => replay);
    render(
      <ConversationViews enabled load={load} pulse={1} sessionId="session-1">
        <div data-conversation-content="true" />
      </ConversationViews>,
    );

    expect(load).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: '轨迹' }));
    await waitFor(() => expect(load).toHaveBeenCalledWith('session-1'));
    expect(document.querySelector('[data-trajectory-pane]')).not.toBeNull();
  });

  it('能力停用时不摆入口，对话仍然可用', () => {
    render(
      <ConversationViews enabled={false} load={async () => replay} pulse={1} sessionId="session-1">
        <div data-conversation-content="true" />
      </ConversationViews>,
    );

    expect(screen.queryByRole('tab', { name: '轨迹' })).toBeNull();
    expect(document.querySelector('[data-conversation-content]')).not.toBeNull();
  });
});
