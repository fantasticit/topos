/**
 * 用户主题的落点：`<dataDir>/themes`，即 `<home>/users/<uid>/themes`。
 *
 * 落点只经平台布局的 `dataDir` 取得，本插件不再占用家目录根下的 `desktop/`
 * （那是桌面宿主自己的配置目录，插件不该在里面放东西）。
 *
 * ## 从 `<home>/desktop/themes` 搬家
 *
 * 上一代把主题放在 `<home>/desktop/themes/<id>/`（不分用户）。首次访问时把旧目录里的主题
 * 逐个搬进来：新的优先、绝不覆盖；搬不动的留在原处、不丢数据、下次访问重试；全部处理完才留标记
 * （判据与用例见 `legacy-dir.ts`）。旧目录不分用户，所以**第一个访问它的用户**拿走这些主题；
 * 缺省的单用户配置下就是那一个用户。搬走之后旧的 `themes/` 目录若已空会被一并删除，
 * `desktop/` 本身（宿主的配置）不动。
 */
import path from 'node:path';

import { createAgentHomeLayout, type AgentHomeLayout } from '@topos/core';

import { migrateLegacyDirectory } from './legacy-dir.js';

/** 主题在用户层数据目录下的目录名。 */
export const THEMES_DATA_DIR = 'themes';

/** 调用方没带用户标识时沿用的缺省用户（两个组合根共同的缺省用户约定）。 */
export const FALLBACK_USER_ID = 'local';

const LEGACY_MARKER = '.legacy-themes-migrated.json';

/** 取主题目录所需的最小上下文：布局给了就用，没给由 home 推出。 */
export interface UserThemesHome {
  readonly home: string;
  readonly layout?: AgentHomeLayout | undefined;
}

export interface ThemesLocation {
  /** 主题目录（平台 `dataDir`）。 */
  readonly dir: string;
  /** 上一代的落点。只在搬家里被读。 */
  readonly legacyDir: string;
}

export function userThemesLocation(
  source: UserThemesHome,
  userId: string | undefined,
): ThemesLocation {
  const layout = source.layout ?? createAgentHomeLayout(source.home);
  return {
    dir: layout.user(userId ?? FALLBACK_USER_ID).dataDir(THEMES_DATA_DIR),
    legacyDir: path.join(layout.root, 'desktop', THEMES_DATA_DIR),
  };
}

/** 保证旧目录已搬进新落点（幂等；失败下次再试），返回主题目录。所有读写入口都先过它。 */
export function themesDirOf(location: ThemesLocation): string {
  migrateLegacyDirectory({
    legacyDir: location.legacyDir,
    targetDir: location.dir,
    markerName: LEGACY_MARKER,
  });
  return location.dir;
}
