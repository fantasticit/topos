/**
 * `/` 唤起清单的纯数据面：针、过滤、键盘步进。
 *
 * 清单只含技能与专家。桌面端没有实现 CLI 那套 `/help` `/new`，
 * 列出来只会点了没反应。
 */
import type { LaunchpadAsset } from './app-state.js';

export type SlashPickKind = 'skill' | 'expert';

export interface SlashPick {
  readonly kind: SlashPickKind;
  readonly id: string;
  readonly title: string;
  readonly summary: string;
}

export interface SlashPickSource {
  readonly skills: readonly LaunchpadAsset[];
  readonly experts: readonly LaunchpadAsset[];
  readonly needle: string;
}

/**
 * 正在挑斜杠项时返回 `/` 后面的针；否则 `undefined`。
 *
 * 一旦出现空白，用户已经在写参数或正文，清单该收。
 */
export function slashNeedle(draft: string): string | undefined {
  if (!draft.startsWith('/')) {
    return undefined;
  }
  if (/\s/u.test(draft)) {
    return undefined;
  }
  return draft.slice(1);
}

export function slashPicks(source: SlashPickSource): readonly SlashPick[] {
  const needle = source.needle.trim().toLowerCase();
  const skills = source.skills.filter((asset) => matches(needle, asset.id, asset.summary ?? ''));
  const experts = source.experts.filter((asset) => matches(needle, asset.id, asset.summary ?? ''));
  return [...skills.map((asset) => assetPick(asset)), ...experts.map((asset) => assetPick(asset))];
}

export function stepActive(current: number, count: number, delta: number): number {
  if (count <= 0) {
    return 0;
  }
  return Math.min(Math.max(current + delta, 0), count - 1);
}

export interface EdgeBox {
  readonly top: number;
  readonly bottom: number;
}

/**
 * 高亮行相对滚动容器该挪多少 `scrollTop`。
 *
 * 不能靠 `scrollIntoView`：页面根节点是 `overflow: hidden`，浏览器会去滚根而不是
 * 清单自己那截 `overflow: auto`，上下键高亮就会掉到视口外。
 */
export function revealDelta(view: EdgeBox, row: EdgeBox): number {
  if (row.bottom > view.bottom) {
    return row.bottom - view.bottom;
  }
  if (row.top < view.top) {
    return row.top - view.top;
  }
  return 0;
}

export function revealInView(panel: HTMLElement, row: HTMLElement): void {
  panel.scrollTop += revealDelta(panel.getBoundingClientRect(), row.getBoundingClientRect());
}

function matches(needle: string, title: string, summary: string): boolean {
  if (needle === '') {
    return true;
  }
  return `${title} ${summary}`.toLowerCase().includes(needle);
}

function assetPick(asset: LaunchpadAsset): SlashPick {
  return {
    kind: asset.kind,
    id: asset.id,
    title: asset.id,
    summary: asset.summary ?? '',
  };
}
