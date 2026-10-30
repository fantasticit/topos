// @vitest-environment jsdom
/**
 * **会话不涉及团队时，团队分区照样要确认外观。**
 *
 * 入口开了 `waitForThemeCommit`：平台要等界面写下 `data-theme-committed` 才算它就绪，而写这个标记的
 * 只有 `SurfaceConfigProvider`。此前没有团队时组件直接返回 `null`、Provider 没挂上，外观确认永远
 * 发不出来；宿主 10 秒后判超时，把这个本该隐藏的分区改成「未能加载」冒出来。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { TeamActivitySurface } from '@/surface-activity/TeamActivitySurface.js';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['themeCommitted'];
});

/** 一个不涉及团队的会话：会话里没有召唤，目录里也没有成组的卡。 */
function clientWithoutTeam(): PluginSurfaceClient {
  const call = async (method: string) => {
    if (method === 'conversation.current') {
      return { sessionId: 's-1', pulse: 1 };
    }
    if (method === 'catalog.read') {
      return { experts: [], groups: [] };
    }
    return undefined;
  };
  return {
    call,
    callControl: async () => undefined,
    report: async () => undefined,
  } as unknown as PluginSurfaceClient;
}

describe('团队活动分区', () => {
  it('会话不涉及团队时也写下外观确认标记，且不渲染任何团队内容', async () => {
    const root = document.createElement('div');
    document.body.append(root);

    const { container } = render(
      <TeamActivitySurface
        client={clientWithoutTeam()}
        appearance={{ scheme: 'light' }}
        root={root}
      />,
    );

    await waitFor(() => {
      expect(document.documentElement.dataset['themeCommitted']).toBeDefined();
    });
    expect(container.querySelector('[data-team-member]')).toBeNull();
  });
});
