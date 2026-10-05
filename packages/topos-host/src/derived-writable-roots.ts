import {
  ensureDerivedWritableRootsByMode,
  type DerivedWritableRootsByMode,
} from '@topos/core/deploy';

/**
 * **这次按沙箱权限档位交给派生运行的额外可写根。**
 *
 * 本函数把这台宿主的事实（主目录、平台）与已校验的 owner 相对落点声明交给
 * `@topos/core/deploy` 的共用实现。只读档只含 owner 落点；工作区写入档才追加本机缺省根；
 * 只在组合根确认会派生运行时调用，避免无端创建目录。
 *
 * ## 边界
 *
 *  1. 这份清单同时是 `Bash` 的可写根，因此只读成员的 `rm -rf` 仍够得着插件声明目录。
 *  2. owner 落点创建后会 realpath 并验证仍位于工作区内；逃逸软链会被逐项排除，不阻断
 *     其余落点或整轮运行。
 *  3. 非 Windows 的工作区写入档包含整个 `$HOME`，用于 `npm`、pip 等依赖缓存；只读档
 *     不继承该范围。
 */
export async function derivedWritableRootsOf(
  homedir: string,
  workspaceRoot: string,
  landingDirnames: readonly string[],
): Promise<DerivedWritableRootsByMode> {
  return ensureDerivedWritableRootsByMode({
    workspaceRoot,
    homedir,
    platform: process.platform,
    landingDirnames,
  });
}
