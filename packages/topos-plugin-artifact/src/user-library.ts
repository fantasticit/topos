/**
 * **一个用户的资料库：把他所有工作空间里的产物列到一起。**
 *
 * 资料库本身是工作区级的（索引根是 `<wsid>/library`），那是对的——产物属于产生它的
 * 那次工作。但用户问的是"我做过的那份东西在哪"，而不是"w1 里有什么"：他多半已经
 * 忘了那是在哪个工作空间里做的，而那正是需要检索的原因。
 *
 * ## 遍历，不是另建一份用户级索引
 *
 * 另建一份意味着**同一件事有两处记录**，而它们迟早不一致：一次发布写了工作区索引、
 * 用户级索引那一半没写成，产物就在总览里消失了，且工作区里明明还在。这类"总览缺东西"
 * 的故障没有任何现象，用户只会以为自己记错了。遍历慢一点，但那种故障不存在。
 *
 * ## 只开索引，不开整个工作区
 *
 * `openWorkspaceContext` 会连带装配提示词来源、三层资产 overlay——列一次产物用不上
 * 这些，而工作空间多起来时那是实打实的开销。
 */
import { listWorkspaceIds, type ProcessContext } from '@topos/core';

import type { ArtifactRecord } from './artifact/types.js';
import { createArtifactLibrary } from './library/library.js';
import { artifactLibraryDirOf } from './library/paths.js';
import type { ArtifactEntry } from './library/records.js';
import type { ArtifactQuery } from './library/search.js';

/** 用户级检索的结果：多带一个"它来自哪个工作空间"。 */
export interface UserArtifactEntry extends ArtifactEntry {
  readonly workspaceId: string;
}

/**
 * 列出这个用户所有工作空间里的产物。
 *
 * ## 关于下面那个 `catch`
 *
 * 它防的是"某一个工作空间读不出来别让整份总览塌掉"。**但当前的本地存储实现根本不抛**：
 * 坏掉的索引行被跳过、索引目录不存在甚至变成一个文件（ENOTDIR），`search` 一律
 * 当成空表。实测过——把这个 catch 换成 `throw`，没有任何用例会红。
 *
 * 所以它是一段**没有用例能证明的防御**，如实写在这里而不是假装它被守住了。留着的
 * 理由只有两条：`listWorkspaceIds` 之后目录可能被别的进程删掉（真实竞态），以及
 * 换一个会抛的存储实现时这里不必再改。真要给它一条能红的用例，得先有一个会抛的
 * `EventStore` 替身，那属于另一次改动。
 */
export async function searchUserArtifacts(
  parent: ProcessContext,
  userId: string,
  query?: ArtifactQuery,
): Promise<readonly UserArtifactEntry[]> {
  const workspaceIds = await listWorkspaceIds(parent, userId);
  const perWorkspace = await Promise.all(
    workspaceIds.map(async (workspaceId) => {
      try {
        const paths = parent.layout.workspace(userId, workspaceId);
        const library = createArtifactLibrary({
          workspaceId,
          index: parent.storage.createEventStore<ArtifactRecord>(artifactLibraryDirOf(paths.dir)),
          blobs: parent.blobs,
        });
        const found = await library.search(query);
        // 带上出处：不带的话，总览里两个同名文件用户没有任何办法分辨。
        return found.map((entry): UserArtifactEntry => ({ ...entry, workspaceId }));
      } catch {
        return [];
      }
    }),
  );
  return perWorkspace.flat();
}
