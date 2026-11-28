import { recordOf, smallJsonObjectOf } from './surface-parse-utils.js';

/** 路由所有者提供侧栏分区；输入只回传该路由，不解释其内容。 */
export interface PluginSidebarSectionDeclaration {
  readonly method: string;
  readonly order: number;
}
export interface PluginSidebarItem {
  readonly key: string;
  readonly title: string;
  readonly summary?: string;
  readonly unread?: number;
  readonly initials?: readonly string[];
  readonly avatar?: string;
  readonly updatedAt?: number;
  readonly input: Readonly<Record<string, unknown>>;
}
export interface PluginSidebarSectionData {
  readonly items: readonly PluginSidebarItem[];
  readonly actions: readonly {
    readonly key: string;
    readonly title: string;
    readonly input: Readonly<Record<string, unknown>>;
  }[];
}
export function sidebarDeclarationOf(value: unknown): PluginSidebarSectionDeclaration | null {
  const row = recordOf(value);
  return row !== null &&
    Object.keys(row).every((key) => key === 'method' || key === 'order') &&
    typeof row.method === 'string' &&
    /^[a-z][a-z0-9.-]{0,127}$/u.test(row.method) &&
    Number.isSafeInteger(row.order) &&
    Number(row.order) >= 0
    ? { method: row.method, order: Number(row.order) }
    : null;
}
function itemOf(value: unknown): PluginSidebarItem | null {
  const row = recordOf(value);
  if (
    row === null ||
    typeof row.key !== 'string' ||
    row.key.length > 160 ||
    typeof row.title !== 'string' ||
    !row.title.trim() ||
    row.title.length > 160
  ) {
    return null;
  }
  const input = smallJsonObjectOf(row.input);
  if (input === null) {
    return null;
  }
  if (row.summary !== undefined && (typeof row.summary !== 'string' || row.summary.length > 300)) {
    return null;
  }
  if (row.unread !== undefined && (!Number.isSafeInteger(row.unread) || Number(row.unread) < 0)) {
    return null;
  }
  if (!validItemMetadata(row)) {
    return null;
  }
  const initials = row.initials;
  if (!validInitials(initials)) {
    return null;
  }
  return {
    key: row.key,
    title: row.title,
    input,
    ...itemMetadata(row),
    ...(typeof row.summary === 'string' ? { summary: row.summary } : {}),
    ...(typeof row.unread === 'number' ? { unread: row.unread } : {}),
    ...(Array.isArray(initials) ? { initials: initials as string[] } : {}),
  };
}
export function parseSidebarSection(value: unknown): PluginSidebarSectionData | null {
  const row = recordOf(value);
  if (
    row === null ||
    !Array.isArray(row.items) ||
    row.items.length > 100 ||
    !Array.isArray(row.actions) ||
    row.actions.length > 10
  ) {
    return null;
  }
  const items = row.items.map(itemOf);
  const actions = row.actions.map(itemOf);
  if (items.some((one) => one === null) || actions.some((one) => one === null)) {
    return null;
  }
  if (
    new Set(items.map((one) => one!.key)).size !== items.length ||
    new Set(actions.map((one) => one!.key)).size !== actions.length
  ) {
    return null;
  }
  return { items: items as PluginSidebarItem[], actions: actions as PluginSidebarItem[] };
}

function validInitials(value: unknown): boolean {
  return (
    value === undefined ||
    (Array.isArray(value) &&
      value.length <= 6 &&
      value.every((one) => typeof one === 'string' && one.length <= 4))
  );
}

function validItemMetadata(row: Record<string, unknown>) {
  const avatar = row.avatar;
  const stamp = row.updatedAt;
  const validAvatar =
    avatar === undefined ||
    (typeof avatar === 'string' &&
      avatar.length <= 131072 &&
      /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/u.test(avatar));
  return (
    validAvatar && (stamp === undefined || (Number.isSafeInteger(stamp) && Number(stamp) >= 0))
  );
}

function itemMetadata(row: Record<string, unknown>) {
  return {
    ...(typeof row.avatar === 'string' ? { avatar: row.avatar } : {}),
    ...(typeof row.updatedAt === 'number' ? { updatedAt: row.updatedAt } : {}),
  };
}
