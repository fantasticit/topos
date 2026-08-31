import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createUiExtensionRegistry } from '@topos/ui-extension';
import { activateUi as activateExpert, owner as expertOwner } from '@topos/plugin-subagent/ui';
import { activateUi as activateTeam, owner as teamOwner } from '@topos/plugin-team/ui';
import { PluginMountPoint } from '@/ui-extensions.js';

afterEach(cleanup);
it.each([null, '', undefined])(
  '有工作区但无会话（%s）时专家团队选择入口只读目录',
  async (sessionId) => {
    const registry = createUiExtensionRegistry();
    await registry.activate(expertOwner, activateExpert);
    await registry.activate(teamOwner, activateTeam);
    const error = vi.fn();
    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method.endsWith('.list')) {
        return { experts: [], teams: [] };
      }
      if (method.endsWith('.current') && params?.sessionId === 'session-ready') {
        throw new Error('current denied');
      }
      throw new Error('session required');
    });
    const services = () => ({ control: { call }, feedback: { error } });
    const contributions = registry
      .list('composer.action')
      .filter((item) => item.id.endsWith(':selection'));
    const view = (selected: string | null | undefined) => (
      <>
        {contributions.map((contribution) => (
          <PluginMountPoint
            key={contribution.id}
            contribution={contribution}
            input={{ workspaceId: 'w', sessionId: selected }}
            services={services}
          />
        ))}
      </>
    );
    const mounted = render(view(sessionId));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(`${teamOwner}.list`, { workspaceId: 'w' }),
    );
    await act(async () => undefined);
    expect(call.mock.calls.map(([method]) => method).sort()).toEqual(
      [`${expertOwner}.list`, `${teamOwner}.list`].sort(),
    );
    expect(error).not.toHaveBeenCalled();
    mounted.rerender(view('session-ready'));
    await waitFor(() => expect(error).toHaveBeenCalledWith('Error: current denied'));
    expect(call).toHaveBeenCalledWith(`${expertOwner}.current`, {
      workspaceId: 'w',
      sessionId: 'session-ready',
    });
    mounted.unmount();
    registry.disposeOwner(expertOwner);
    registry.disposeOwner(teamOwner);
  },
);
