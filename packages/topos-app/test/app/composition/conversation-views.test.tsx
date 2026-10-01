import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionReplay } from '@topos/core/observability';
import { ConversationViews } from '@/app/composition/ConversationViews.js';

const replay: SessionReplay = { events: 0, runs: [] };

afterEach(cleanup);

describe('当前会话的轨迹视图接线', () => {
  it('弹窗未打开时不读取轨迹，打开后加载且不替换对话', async () => {
    const load = vi.fn(async () => replay);
    const onClose = vi.fn();
    const view = render(
      <ConversationViews
        enabled
        load={load}
        onClose={onClose}
        open={false}
        pulse={1}
        sessionId="session-1"
        sessionTitle="第一问"
      >
        <div data-conversation-content="true" />
      </ConversationViews>,
    );

    expect(load).not.toHaveBeenCalled();
    expect(screen.queryByRole('tab', { name: '轨迹' })).toBeNull();
    expect(screen.queryByRole('dialog', { name: /^轨迹/ })).toBeNull();
    view.rerender(
      <ConversationViews
        enabled
        load={load}
        onClose={onClose}
        open
        pulse={1}
        sessionId="session-1"
        sessionTitle="第一问"
      >
        <div data-conversation-content="true" />
      </ConversationViews>,
    );
    await waitFor(() => expect(load).toHaveBeenCalledWith('session-1'));
    expect(screen.getByRole('dialog', { name: /^轨迹/ })).not.toBeNull();
    expect(document.querySelector('[data-trajectory-pane]')).not.toBeNull();
    expect(document.querySelector('[data-conversation-content]')).not.toBeNull();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('能力停用时不摆入口，对话仍然可用', () => {
    render(
      <ConversationViews
        enabled={false}
        load={async () => replay}
        onClose={vi.fn()}
        open
        pulse={1}
        sessionId="session-1"
        sessionTitle="第一问"
      >
        <div data-conversation-content="true" />
      </ConversationViews>,
    );

    expect(screen.queryByRole('dialog', { name: /^轨迹/ })).toBeNull();
    expect(document.querySelector('[data-conversation-content]')).not.toBeNull();
  });
});
