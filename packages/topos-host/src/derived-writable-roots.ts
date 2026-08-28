import { ensureDerivedWritableRoots } from '@topos/core/deploy';
import {
  draftsDirnameOf,
  outputDirnameOf,
  type ArtifactRuntimeConfig,
} from '@topos/plugin-artifact';

/**
 * **这台宿主给产物那一块的配置，只此一份。**
 *
 * 空配置即取插件自己的缺省（`out/` / `drafts/`、缺省保留策略）——宿主不替它决定。
 * 它同时供产物配置口袋与派生运行可写根读取，避免两处对交付目录给出不同答案。
 */
export const HOST_ARTIFACT_CONFIG: ArtifactRuntimeConfig = Object.freeze({});

/**
 * **这次交给派生运行（成员 / 子代理）的全部额外可写根。**
 *
 * 本函数把这台宿主的事实（主目录、平台、交付目录叫什么）交给
 * `@topos/core/deploy` 的共用实现。算出的清单同时包含交付落点与本机缺省可写根；
 * 只在组合根确认会派生运行时调用，避免无端创建目录。
 */
export async function derivedWritableRootsOf(
  homedir: string,
  workspaceRoot: string,
): Promise<readonly string[]> {
  return ensureDerivedWritableRoots({
    workspaceRoot,
    homedir,
    platform: process.platform,
    // 目录名从产物配置取，不抄插件缺省，确保工具落点与沙箱可写根始终一致。
    landingDirnames: [outputDirnameOf(HOST_ARTIFACT_CONFIG), draftsDirnameOf(HOST_ARTIFACT_CONFIG)],
  });
}
