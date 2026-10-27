// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
const { mounted } = vi.hoisted(() => ({ mounted: vi.fn() }));
vi.mock('@/app/composition/PluginFeedback.js', () => ({
  PluginFeedbackLayer: ({ children }: { children: ReactNode }) => {
    mounted();
    return children;
  },
}));
afterEach(() => {
  cleanup();
  mounted.mockClear();
});
it('新任务首页和管理页面均接入会话布局以外的反馈承载器', () => {
  const first = render(
    <App initial={{ ...initialState(), currentSessionId: null, route: 'transcript' }} />,
  );
  expect(mounted).toHaveBeenCalled();
  first.unmount();
  mounted.mockClear();
  render(<App initial={{ ...initialState(), route: 'plugins' }} />);
  expect(mounted).toHaveBeenCalled();
});
