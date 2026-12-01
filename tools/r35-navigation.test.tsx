import { useReducer } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  NavigationGuardProvider,
  NavigationGuardDialog,
} from '../packages/topos-app/src/shared/ui/NavigationGuard.js';
import { useGuardedAppDispatch } from '../packages/topos-app/src/app/composition/use-guarded-navigation.js';
import { initialState, reduceApp } from '../packages/topos-app/src/app/composition/app-state.js';
import { TerminalPane } from '../packages/topos-plugin-terminal/src/surface/terminal-workspace.js';
import { r35ControlFixture } from '../packages/topos-plugin-terminal/test/r35-control-fixture.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
vi.mock('@xterm/xterm', () => ({ Terminal: class {} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
afterEach(cleanup);
function TaskSwitch({ client }: { client: PluginSurfaceClient }) {
  const [state, dispatch] = useReducer(reduceApp, {
    ...initialState(),
    workspaceId: 'w',
    currentSessionId: 'a',
  });
  const navigate = useGuardedAppDispatch(dispatch, state);
  return (
    <>
      <button
        onClick={() =>
          navigate({
            type: 'select-session',
            sessionId: state.currentSessionId === 'a' ? 'b' : 'a',
          })
        }
      >
        切换任务
      </button>
      <output data-session-id={state.currentSessionId} />
      <TerminalPane
        client={client}
        workspaceId="w"
        workspaceName="工作区"
        sessionId={state.currentSessionId}
      />
      <NavigationGuardDialog />
    </>
  );
}
it('真实导航守卫下，持久化中断实例不阻止切换，也不被任务切换关闭', async () => {
  const f = await r35ControlFixture();
  const calls: string[] = [];
  const client = {
    callControl: async (method: string, params: Record<string, unknown> = {}) => {
      calls.push(method);
      return f.restarted.handle(f.context, method, params);
    },
    report: async () => undefined,
  } as unknown as PluginSurfaceClient;
  try {
    expect(await f.restarted.handle(f.context, 'terminal.list', {})).toMatchObject([
      { state: 'interrupted' },
    ]);
    const view = render(
      <NavigationGuardProvider>
        <TaskSwitch client={client} />
      </NavigationGuardProvider>,
    );
    await view.findByRole('tab');
    fireEvent.click(view.getByRole('button', { name: '切换任务' }));
    await waitFor(() =>
      expect(view.container.querySelector('output')?.getAttribute('data-session-id')).toBe('b'),
    );
    await waitFor(() => expect(view.queryAllByRole('tab')).toHaveLength(0));
    expect(view.queryByRole('dialog')).toBeNull();
    fireEvent.click(view.getByRole('button', { name: '切换任务' }));
    await view.findByRole('tab');
    expect(view.container.querySelector('output')?.getAttribute('data-session-id')).toBe('a');
    expect(calls).not.toContain('terminal.close');
  } finally {
    cleanup();
    await f.dispose();
  }
});
