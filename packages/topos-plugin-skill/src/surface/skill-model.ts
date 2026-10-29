/** 技能目录页的纯逻辑：页签、过滤、头像色调。组件只做呈现。 */
import type { SkillSurfaceItem } from '../browser.js';

export { AVATAR_TONES, toneOf, type AvatarTone } from '../avatar-tone.js';

export type SkillOrigin = 'builtin' | 'user' | 'workspace';
export type SkillTabId = 'all' | SkillOrigin | 'disabled';
export interface SkillTab {
  readonly id: SkillTabId;
  readonly count: number;
}

export const SKILL_TAB_LABELS: Readonly<Record<SkillTabId, string>> = {
  all: '全部',
  builtin: '内置',
  user: '用户级',
  workspace: '工作区',
  disabled: '已停用',
};

export function originOf(item: SkillSurfaceItem): SkillOrigin {
  return item.origin ?? 'builtin';
}

export function isEnabled(item: SkillSurfaceItem): boolean {
  return item.enabled !== false;
}

const ORDER: readonly SkillTabId[] = ['builtin', 'user', 'workspace', 'disabled'];

function inTab(item: SkillSurfaceItem, tab: SkillTabId): boolean {
  if (tab === 'all') {
    return true;
  }
  return tab === 'disabled' ? !isEnabled(item) : originOf(item) === tab;
}

/** 「全部」永远在；其余数量为 0 的页签不出现。 */
export function tabsOf(items: readonly SkillSurfaceItem[]): readonly SkillTab[] {
  const counted = ORDER.map((id) => ({
    id,
    count: items.filter((item) => inTab(item, id)).length,
  }));
  return [{ id: 'all', count: items.length }, ...counted.filter((tab) => tab.count > 0)];
}

/** 当前页签的最后一项被移走时回到「全部」。 */
export function resolveTab(tab: SkillTabId, items: readonly SkillSurfaceItem[]): SkillTabId {
  return tabsOf(items).some((one) => one.id === tab) ? tab : 'all';
}

export function visibleItems(
  items: readonly SkillSurfaceItem[],
  tab: SkillTabId,
  query: string,
): readonly SkillSurfaceItem[] {
  const needle = query.trim().toLocaleLowerCase();
  return items.filter(
    (item) =>
      inTab(item, tab) &&
      (needle === '' ||
        [item.name, item.displayName, item.description].some((text) =>
          text?.toLocaleLowerCase().includes(needle),
        )),
  );
}

export function labelOf(item: SkillSurfaceItem): string {
  return item.displayName ?? item.name;
}

export function messageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.trim() === '' ? '操作未能完成。请检查插件状态后重试。' : text;
}

export function archiveSkillName(filename: string): string {
  return filename.replace(/\.(?:tar\.gz|tgz|tar|zip)$/iu, '');
}
