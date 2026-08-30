import path from 'node:path';
import { DEFAULT_OUTPUT_DIRNAME } from '@topos/core';
/** 解析揭示目标只需要产物的这两样东西。窄到这个程度是为了它能被直接喂假数据。 */
export interface RevealSource {
  readonly name: string;
  readonly origin: { readonly via: string };
}

/** 交付目录那条路走得通的两种来路。**`recovered` 不在其中**，见下。 */
const DELIVERED_VIA = new Set(['output-dir', 'publish']);

/**
 * 这件产物**对应交付目录里的哪个文件**；答不上来时 `undefined`。
 *
 * 产物是内容快照，它在盘上的真身是一个哈希命名的 blob——那串十六进制对用户没有
 * 任何意义。有意义的是这件东西在交付目录里的那个文件，而今天**两条产生路径都落在
 * 那里、且都以产物名当相对路径**：
 *
 *  - `output-dir`——收录时名字就是相对 `out/` 的路径（`artifact/collect.ts` 的
 *    `nameOf`，层级刻意不压平）；
 *  - `publish`——新契约下 `artifact_publish` 自己把内容写进 `out/<name>`
 *    （`tools/artifact-write.ts` 的 `landArtifactFile`），落点不再由模型指定。
 *
 * **`publish` 这一档是改过的。** 旧契约收的是一个任意工作区路径，源路径又没落进
 * 记录（`ArtifactOrigin` 只有会话、运行、工具、来源方式四样），所以这里此前把它
 * 一律判成"说不出来"。契约改了而这里没跟着改，后果不只是「打开位置」开错地方：
 * 「这份东西在盘上还在不在」会对**每一件发布产物**答成"不在"——那是另一个谎。
 *
 * `recovered` 是从对象存储里捞回来的残骸，名称与溯源本就不可考，它没有答案。
 * **不许拿名字去猜**：猜错的形态是把一件其实还在的东西说成不在。
 *
 * **越界的名字同样没有答案**：产物名来自模型写下的文件名，`../` 与绝对路径都进得来，
 * 而工作区之外的路径既不该摆到文件管理器里，也不该拿去回答"交付了没有"。
 */
export function deliveredPathOf(workspaceRoot: string, source: RevealSource): string | undefined {
  if (!DELIVERED_VIA.has(source.origin.via) || source.name === '') {
    return undefined;
  }
  const outDir = path.join(workspaceRoot, DEFAULT_OUTPUT_DIRNAME);
  const target = path.resolve(outDir, source.name);
  const inside = target.startsWith(`${outDir}${path.sep}`);
  return inside ? target : undefined;
}

/**
 * 这件产物该揭示**哪个路径**。
 *
 * 答不上来时退到工作区根——那仍然是一次有用的操作（用户看得到自己的工作区在哪），
 * 比报一句「找不到」强。
 */
export function revealTargetOf(workspaceRoot: string, source: RevealSource): string {
  return deliveredPathOf(workspaceRoot, source) ?? workspaceRoot;
}
