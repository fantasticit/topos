import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UiServicesFactory } from '@topos/ui-extension';
import { ConnectorsPane } from '@/AppPanes.js';

afterEach(cleanup);
const owner = '@topos/plugin-team';
const tab = `${owner}:workspace-teams`;

function servicesOf(
  names: readonly string[],
  read?: (name: string) => Promise<string | undefined>,
): UiServicesFactory {
  return () => ({
    control: {
      async call(method, params) {
        if (method === `${owner}.team-list`) {
          return { names };
        }
        if (method === `${owner}.team-read`) {
          return { body: await read?.(String(params?.name)) };
        }
        return {};
      },
    },
  });
}

describe('团队目录经通用页签挂载', () => {
  it('每个登记项对应一张卡片，顺序保持控制面返回顺序', async () => {
    const view = render(
      <ConnectorsPane
        defaultTab={tab}
        workspaceId="w"
        uiServices={servicesOf(['review', 'research-brief'])}
      />,
    );
    await waitFor(() =>
      expect(view.container.querySelectorAll('[data-connector-kind="team"]')).toHaveLength(2),
    );
    expect(
      [...view.container.querySelectorAll('[data-connector-kind="team"]')].map((node) =>
        node.getAttribute('data-asset-id'),
      ),
    ).toEqual(['review', 'research-brief']);
  });
  it('启用的空目录仍有稳定页签并提供配置说明', async () => {
    const view = render(<ConnectorsPane defaultTab={tab} uiServices={servicesOf([])} />);
    expect(view.container.querySelector(`[data-tab="${tab}"]`)).not.toBeNull();
    await waitFor(() =>
      expect(view.container.querySelector('[data-asset-empty="team"]')).not.toBeNull(),
    );
  });
  it('会话成员数量不参与工作区目录的内容计算', async () => {
    const view = render(
      <ConnectorsPane
        defaultTab={tab}
        workspaceId="w"
        sessionId="running-session"
        uiServices={servicesOf([])}
      />,
    );
    await waitFor(() =>
      expect(view.container.querySelector('[data-asset-empty="team"]')).not.toBeNull(),
    );
    expect(view.container.querySelector('[data-member-roster]')).toBeNull();
  });
  it('点开团章时调用当前owner控制面且保留只读呈现', async () => {
    const read = vi.fn(async () => '# review');
    const view = render(
      <ConnectorsPane defaultTab={tab} workspaceId="w" uiServices={servicesOf(['review'], read)} />,
    );
    await waitFor(() =>
      expect(view.container.querySelector('[data-asset-id="review"]')).not.toBeNull(),
    );
    await userEvent.click(view.container.querySelector('[data-asset-id="review"]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-team-charter="review"]')).not.toBeNull(),
    );
    expect(read).toHaveBeenCalledWith('review');
    expect(
      document.querySelector('[data-team-charter]')?.getAttribute('data-asset-write-scope'),
    ).toBe('none');
    expect(document.querySelector('[data-asset-save]')).toBeNull();
  });
  it('读取无正文时不生成空详情面板', async () => {
    const read = vi.fn(async () => undefined);
    const view = render(
      <ConnectorsPane defaultTab={tab} uiServices={servicesOf(['review'], read)} />,
    );
    await waitFor(() =>
      expect(view.container.querySelector('[data-asset-id="review"]')).not.toBeNull(),
    );
    await userEvent.click(view.container.querySelector('[data-asset-id="review"]')!);
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
    expect(document.querySelector('[data-team-charter]')).toBeNull();
  });
  it('完整App通过受owner约束的代理读取团章', async () => {
    const { App } = await import('@/App.js');
    const { initialState } = await import('@/app-state.js');
    const { createFakeHost } = await import('./fake-host.js');
    const host = createFakeHost();
    const inner = host.call.bind(host);
    host.call = async (method, params) => {
      const fallback = await inner(method, params);
      if (method === 'workspace.list') {
        return [{ id: 'w1', name: 'w1' }];
      }
      if (method === `${owner}.team-list`) {
        return { names: ['review'] };
      }
      if (method === `${owner}.team-read`) {
        return { body: '# review' };
      }
      return fallback;
    };
    render(
      <App bridge={host} initial={{ ...initialState(), route: 'connectors', workspaceId: 'w1' }} />,
    );
    await waitFor(() => expect(document.querySelector(`[data-tab="${tab}"]`)).not.toBeNull());
    await userEvent.click(document.querySelector(`[data-tab="${tab}"]`)!);
    await waitFor(() => expect(document.querySelector('[data-asset-id="review"]')).not.toBeNull());
    await userEvent.click(document.querySelector('[data-asset-id="review"]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-team-charter="review"]')).not.toBeNull(),
    );
    expect(host.calls.some((entry) => entry.method === `${owner}.team-read`)).toBe(true);
  });
});
