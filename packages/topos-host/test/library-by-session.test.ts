/**
 * **问「这条会话产出了什么」，不该把整个资料库端上来。**
 *
 * ## 它要解决的事
 *
 * 界面开场无条件拉一次全量产物（`library.search-all`），只为了给转录和输入区那两处
 * 填「当前这条会话产出了哪几份东西」。实测一台真实机器上那一次应答是 **32532 行、
 * 13.4 MB**——一次 JSON 解析、一份进 React 状态的三万条数组，全为了显示其中的几条。
 *
 * 数字之所以这么大，是因为约定输出目录是**递归全收**的（`collect.ts` 明写不看后缀）：
 * 模型在 `out/` 里跑了一个前端工程，一次构建就把 `dist/` 与依赖目录整个灌了进来。
 * 那是另一件事（收录侧的口径），这里只管**别把它们全端到界面上**。
 *
 * ## 判据
 *
 * 落在**答出来的行**上：给了会话就只答那条会话的。不落在"发了几次 RPC"——那是调用方
 * 的事，这一层要保证的是这个筛选真的存在，否则调用方带上参数也没用（而它不会报错，
 * 只会照旧答出三万行）。
 */
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';

import { artifactControlRequest, withArtifactHost } from './artifact-control-fixture.js';
import { publishFromSession } from './support.js';

/** 照客户端真正走的那条路问一次。 */
async function searchAll(
  host: Parameters<Parameters<typeof withArtifactHost>[0]>[0],
  params?: Record<string, unknown>,
): Promise<readonly { readonly name: string }[]> {
  const response = await dispatchControl(
    host,
    params === undefined
      ? artifactControlRequest('1', 'library.search-all')
      : artifactControlRequest('1', 'library.search-all', params),
  );
  // 这一档回的是**信封**（行 + 总数）：截断之后界面要说得出"其实有多少件"。
  return (response as { result: { items: readonly { name: string }[] } }).result.items;
}

async function seed(host: Parameters<Parameters<typeof withArtifactHost>[0]>[0]): Promise<void> {
  await host.createWorkspace('w1', 'w1');
  await publishFromSession(host, 'w1', 'a-甲.md', 'session-a');
  await publishFromSession(host, 'w1', 'a-乙.md', 'session-a');
  await publishFromSession(host, 'w1', 'b-丙.md', 'session-b');
}

describe('按会话检索产物', () => {
  /**
   * **闸门在控制面的参数白名单上，不在检索本身。**
   *
   * `ArtifactQuery` 一直认得 `sessionId`；断的是 `artifactQueryOf`——它只挑出 `kind`，
   * 其余一律扔掉。所以这条用例走 `dispatchControl` 而不是直接调底层检索：
   * 后者本来就是绿的，测它证明不了客户端带上参数会不会有用。
   */
  it('只答这条会话产出的那些', async () => {
    await withArtifactHost(async (host) => {
      await seed(host);

      const found = await searchAll(host, { sessionId: 'session-a' });

      expect(found.map((one) => one.name).sort()).toEqual(['a-乙.md', 'a-甲.md']);
    });
  });

  it('不给会话就照旧答全部——总览那一页要的正是这一份', async () => {
    await withArtifactHost(async (host) => {
      await seed(host);

      expect(await searchAll(host)).toHaveLength(3);
    });
  });

  it('会话与类别一起给时两条都算数', async () => {
    await withArtifactHost(async (host) => {
      await seed(host);

      const found = await searchAll(host, { sessionId: 'session-a', kind: 'image' });

      expect(found).toEqual([]);
    });
  });
});
