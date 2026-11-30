import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useReadyConversation } from '@/app/composition/use-ready-conversation.js';
afterEach(cleanup);
it('连续切换只交付当前目标，跨工作区和离开对话页不保留旧内容', () => {
  const input = {
    sessionId: 'a',
    workspace: { id: 'w' },
    route: 'transcript',
    conversationReady: true,
  };
  const view = renderHook((props) => useReadyConversation(props), { initialProps: input });
  view.rerender({ ...input, sessionId: 'b', conversationReady: false });
  expect(view.result.current.visible.sessionId).toBe('a');
  expect(view.result.current.pending).toBe(true);
  view.rerender({ ...input, sessionId: 'c', conversationReady: false });
  expect(view.result.current.visible.sessionId).toBe('a');
  view.rerender({ ...input, sessionId: 'c' });
  expect(view.result.current.visible.sessionId).toBe('c');
  view.rerender({ ...input, sessionId: 'b', workspace: { id: 'other' }, conversationReady: false });
  expect(view.result.current.visible.sessionId).toBe('b');
  expect(view.result.current.pending).toBe(false);
  view.rerender({ ...input, sessionId: 'd', route: 'preferences', conversationReady: false });
  expect(view.result.current.visible.route).toBe('preferences');
});
