/**
 * **上限在宿主这一侧生效，且截断必须说得出总数。**
 *
 * ## 它要解决的事
 *
 * 实测：工作区 `custw` 的资料库索引是 40 MB / 61,162 条，其中 61,094 条属于同一条
 * 会话——一次任务把一棵 74,349 个文件的构建产物树放进了交付目录，收录器一个不落地
 * 全收了。打开那条会话时 `library.search-all { sessionId }` 答出 **61,094 行 /
 * 38.5 MB**，整份进 webview、进 React 状态：白屏。
 *
 * ## 判据落在哪
 *
 * 两条，缺一条这次改动就白做：
 *
 *  1. **回的行数真的被截住了**——拉回去再截等于那 38.5 MB 已经过了线，代价一分没省；
 *  2. **总数照实说**——界面上那句「共 N 件，此处显示最近 M 件」靠它。少了它，
 *     降级就成了静默少显示，而用户会以为产物丢了（`rules/user-facing-copy.md`）。
 *
 * 走 `dispatchControl` 而不是直接调底层检索：断的一直是控制面那道
 * 逐字段白名单（`artifactQueryOf`），下面那一层本来就认得 `limit`。测下面那一层
 * 证明不了客户端带上参数会不会有用。
 */
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';

import { artifactControlRequest, withArtifactHost } from './artifact-control-fixture.js';
import { publishFromSession } from './support.js';

type Host = Parameters<Parameters<typeof withArtifactHost>[0]>[0];

interface LibraryPageResult {
  readonly items: readonly { readonly name: string; readonly createdAt: number }[];
  readonly total: number;
}

async function searchAll(host: Host, params?: Record<string, unknown>): Promise<LibraryPageResult> {
  const response = await dispatchControl(
    host,
    params === undefined
      ? artifactControlRequest('1', 'library.search-all')
      : artifactControlRequest('1', 'library.search-all', params),
  );
  return (response as { result: LibraryPageResult }).result;
}

async function seed(host: Host, count: number): Promise<void> {
  await host.createWorkspace('w1', 'w1');
  for (let index = 0; index < count; index += 1) {
    await publishFromSession(host, 'w1', `f-${String(index).padStart(3, '0')}.md`, 'session-a');
  }
}

describe('资料库列举的上限与总数', () => {
  it('给了上限就只回那么多行，总数仍是这一档本来会列出来的件数', async () => {
    await withArtifactHost(async (host) => {
      await seed(host, 7);

      const page = await searchAll(host, { limit: 3 });

      expect(page.items).toHaveLength(3);
      expect(page.total).toBe(7);
    });
  });

  it('截断取的是最近的那几件，不是遍历撞见的头几件', async () => {
    await withArtifactHost(async (host) => {
      await seed(host, 6);

      const page = await searchAll(host, { limit: 2 });

      const all = await searchAll(host);
      const newest = [...all.items]
        .sort((left, right) => right.createdAt - left.createdAt)
        .slice(0, 2)
        .map((row) => row.name);
      expect(page.items.map((row) => row.name)).toEqual(newest);
    });
  });

  it('上限与会话一起给时两条都算数：总数只数这条会话的', async () => {
    await withArtifactHost(async (host) => {
      await host.createWorkspace('w1', 'w1');
      await publishFromSession(host, 'w1', 'a-1.md', 'session-a');
      await publishFromSession(host, 'w1', 'a-2.md', 'session-a');
      await publishFromSession(host, 'w1', 'a-3.md', 'session-a');
      await publishFromSession(host, 'w1', 'b-1.md', 'session-b');

      const page = await searchAll(host, { sessionId: 'session-a', limit: 1 });

      expect(page.items).toHaveLength(1);
      expect(page.total).toBe(3);
    });
  });

  it('不给上限就一件不少，总数与行数相等', async () => {
    await withArtifactHost(async (host) => {
      await seed(host, 4);

      const page = await searchAll(host);

      expect(page.items).toHaveLength(4);
      expect(page.total).toBe(4);
    });
  });

  it('上限拼错时当场拒绝，不静默塌成一页空白', async () => {
    await withArtifactHost(async (host) => {
      await seed(host, 2);

      const response = await dispatchControl(
        host,
        artifactControlRequest('1', 'library.search-all', { limit: 0 }),
      );

      expect('error' in response).toBe(true);
    });
  });
});
