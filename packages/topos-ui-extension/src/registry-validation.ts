import type {
  UiSlotName,
  UiContributionMap,
  UiContribution,
  UiScope,
  NavItemContribution,
} from './types.js';
import { UI_SLOT_NAMES } from './types.js';

export interface PendingContribution<S extends UiSlotName = UiSlotName> {
  readonly owner: string;
  readonly slot: S;
  readonly contribution: UiContributionMap[S];
}

export const KEYED_SLOTS: ReadonlySet<UiSlotName> = new Set([
  'markdown.fence',
  'transcript.row',
  'transcript.tool',
  'panes.route',
  'mention.source',
]);

const OWNER = /^(?:@[a-z0-9._-]+\/[a-z0-9._-]+|[a-z][a-z0-9._-]*)$/;
const LOCAL_ID = /^[a-z][a-z0-9._-]*$/;

export function keyOf(contribution: UiContributionMap[UiSlotName]): string | undefined {
  return 'key' in contribution && typeof contribution.key === 'string'
    ? contribution.key
    : undefined;
}

export function visibleAt(contribution: UiContribution, scope: UiScope): boolean {
  const asked = contribution.scope ?? 'root';
  if (scope === 'session') {
    return true;
  }
  if (scope === 'session-maybe') {
    return asked !== 'session';
  }
  return asked === 'root';
}

export function compareContributions(left: UiContribution, right: UiContribution): number {
  const order = (left.order ?? 0) - (right.order ?? 0);
  if (order !== 0) {
    return order;
  }
  const owner = left.owner.localeCompare(right.owner);
  return owner === 0 ? left.id.localeCompare(right.id) : owner;
}

export function assertOwner(owner: string): void {
  if (!OWNER.test(owner)) {
    throw new Error(`UI extension owner 不合法：${owner}`);
  }
}

export function assertContribution(
  owner: string,
  slot: UiSlotName,
  contribution: UiContributionMap[UiSlotName],
): void {
  assertOwner(owner);
  if (!(UI_SLOT_NAMES as readonly string[]).includes(slot)) {
    throw new Error(`UI slot 不存在：${slot}`);
  }
  const prefix = `${owner}:`;
  const localId = contribution.id.startsWith(prefix) ? contribution.id.slice(prefix.length) : '';
  if (!LOCAL_ID.test(localId)) {
    throw new Error(`UI contribution id 必须归 owner ${owner} 所有：${contribution.id}`);
  }
  if (slot === 'markdown.fence' && !/^[a-z0-9][a-z0-9._+-]*$/.test(keyOf(contribution) ?? '')) {
    throw new Error('UI fence language 必须是非空小写语言标识。');
  }
  if (slot === 'nav.item') {
    const route = (contribution as NavItemContribution).route;
    if (!route.startsWith(`plugin:${owner}:`) || !LOCAL_ID.test(route.slice(owner.length + 8))) {
      throw new Error(`UI contribution route 必须归 owner ${owner} 所有：${route}`);
    }
  }
  if (slot === 'panes.route') {
    const route = keyOf(contribution);
    if (
      route === undefined ||
      !route.startsWith(`plugin:${owner}:`) ||
      !LOCAL_ID.test(route.slice(owner.length + 8))
    ) {
      throw new Error(`UI route key 必须归 owner ${owner} 所有：${route ?? ''}`);
    }
  }
  if (typeof contribution.mount !== 'function') {
    throw new Error(`UI contribution ${contribution.id} 缺少 mount。`);
  }
}
