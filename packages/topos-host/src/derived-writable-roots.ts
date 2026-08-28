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
 *
 * ## 已知安全代价
 *
 *  1. 这份清单同时是 `Bash` 的可写根，因此只读成员的 `rm -rf` 仍够得着交付目录。
 *     已发布产物在内容寻址资料库里有快照，但用户自己放入的文件与草稿目录无法恢复。
 *  2. 沙箱会先 realpath 交付目录；它若是指向同步盘或共享目录的软链，只读成员会获得
 *     链接目标的完整写删权限。这条能力在新增交付根之前并不存在。
 *  3. 非 Windows 的缺省根还包含整个 `$HOME`，目的是让可写成员运行 `npm install`、pip
 *     等会写依赖缓存的命令；可写根目前不按运行模式区分，因此只读成员也拿到同一范围。
 *     凭据目录仍由工具层禁区阻挡，但主目录的其他内容不在该禁区内。
 *
 * 第三条并非本次新引入：过去通过继承父运行得到的范围同样包含主目录，且可能被宿主放得
 * 更宽；显式重算只收窄了额外放宽的部分，没有关闭主目录写入。
 *
 * 真正关闭这些口子需要让额外可写根按运行模式分档：只读运行只拿交付落点，可写运行
 * 才拿依赖缓存目录。现有沙箱策略没有这种表达能力，因此此处保留现场论证，不能把它
 * 当成“只给产物目录”的无风险配置。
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
