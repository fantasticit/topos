/**
 * **「我的文件」要实时补上新文件**（迁入隔离界面之前 App 按发布帧补行，硬切 C3c 删掉了那条路）。
 *
 * 恢复走 G5 的主题订阅：界面订本插件清单声明的 `artifact.library.changed`，收到变化或 resync
 * 就按当前筛选重列一次——资料库 control 答的才是当前事实。退订之后的推送不再触发重列。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { LibraryRow } from '@/surface/library/model/library-row.js';
import { LibrarySurfaceApp } from '@/surface/library-surface.js';
import type { PluginSurfaceTopicMessage } from '@topos/plugin-ui-api';

import { controlCalls, fakeSurfaceClient } from '../../support/fake-surface-client.js';

afterEach(() => {
  cleanup();
});

function rowOf(id: string): LibraryRow {
  return {
    id,
    name: `${id}.md`,
    kind: 'document',
    status: 'available',
    bytes: 12,
    createdAt: 1,
    mediaType: 'text/markdown',
    sessionId: 's1',
    workspaceId: 'w1',
  };
}

function shownIds(): readonly string[] {
  return [...document.querySelectorAll('[data-library-id]')].map(
    (node) => node.getAttribute('data-library-id') ?? '',
  );
}

function liveClient() {
  let rows: LibraryRow[] = [rowOf('a1')];
  const base = fakeSurfaceClient({ 'library.search-all': () => ({ items: rows }) });
  const topics: string[] = [];
  const unsubscribed: string[] = [];
  let deliver: ((message: PluginSurfaceTopicMessage) => void) | undefined;
  let resync: (() => void) | undefined;
  const client = {
    ...base,
    subscribe(
      topic: string,
      onMessage: (message: PluginSurfaceTopicMessage) => void,
      onResync: () => void,
    ) {
      topics.push(topic);
      deliver = onMessage;
      resync = onResync;
      return () => {
        unsubscribed.push(topic);
        deliver = undefined;
        resync = undefined;
      };
    },
  };
  return {
    client,
    topics,
    unsubscribed,
    setRows(next: LibraryRow[]) {
      rows = next;
    },
    push: () => deliver?.({ seq: 1, payload: { workspaceId: 'w1' } }),
    resync: () => resync?.(),
    searches: () => controlCalls(base, 'library.search-all').length,
  };
}

describe('我的文件：新文件实时出现', () => {
  it('订本插件的变更主题，收到变化即重列并补上新文件', async () => {
    const live = liveClient();
    render(<LibrarySurfaceApp client={live.client} scheme="light" />);
    await waitFor(() => expect(shownIds()).toEqual(['a1']));
    expect(live.topics).toEqual(['artifact.library.changed']);

    live.setRows([rowOf('a1'), rowOf('a2')]);
    live.push();
    await waitFor(() => expect([...shownIds()].sort()).toEqual(['a1', 'a2']));

    // resync 说中间可能丢了变化：同样重列一次。
    live.setRows([rowOf('a1'), rowOf('a2'), rowOf('a3')]);
    live.resync();
    await waitFor(() => expect(shownIds()).toHaveLength(3));
  });

  it('卸下之后退订，再来的推送不触发重列', async () => {
    const live = liveClient();
    const view = render(<LibrarySurfaceApp client={live.client} scheme="light" />);
    await waitFor(() => expect(shownIds()).toEqual(['a1']));
    view.unmount();
    expect(live.unsubscribed).toEqual(['artifact.library.changed']);
    const before = live.searches();
    live.push();
    expect(live.searches()).toBe(before);
  });
});
