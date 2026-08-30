import type { SlashCommand } from './slash.js';
import type { ComposerCommandChoice } from './ui-composer-commands.js';

export type SlashPickKind = 'command' | 'extension';
export interface SlashPick {
  readonly kind: SlashPickKind;
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly extension?: ComposerCommandChoice | undefined;
}
export interface SlashPickSource {
  readonly commands?: readonly SlashCommand[] | undefined;
  readonly extensions?: readonly ComposerCommandChoice[] | undefined;
  readonly needle: string;
}
export function slashNeedle(draft: string): string | undefined {
  return /(?:^|\s)\/(\S*)$/u.exec(draft)?.[1];
}
export function slashAtLineStart(draft: string): boolean {
  return draft.startsWith('/') && !/\s/u.test(draft);
}
/** 运行时命令仅补全，UI贡献自行执行；领域分组和行为全部由插件提供。 */
export function slashPicks(source: SlashPickSource): readonly SlashPick[] {
  const needle = source.needle.trim().toLowerCase();
  const commands = (source.commands ?? []).map((command) => ({
    kind: 'command' as const,
    id: command.name,
    title:
      command.argHint === undefined ? `/${command.name}` : `/${command.name} ${command.argHint}`,
    summary: command.summary,
  }));
  const extensions = (source.extensions ?? []).map((extension) => ({
    kind: 'extension' as const,
    id: extension.id,
    title: extension.title,
    summary: extension.summary,
    extension,
  }));
  return [...commands, ...extensions].filter((pick) =>
    `${pick.title} ${pick.summary}`.toLowerCase().includes(needle),
  );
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

export function handleSlashKey(
  event: KeyboardEvent,
  listing: boolean,
  picks: readonly SlashPick[],
  active: number,
  setActive: (index: number) => void,
  pick: (item: SlashPick) => void,
): boolean {
  if (!listing) {
    return false;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    setActive(stepActive(active, picks.length, event.key === 'ArrowDown' ? 1 : -1));
    return true;
  }
  if (event.key !== 'Enter' || event.shiftKey) {
    return false;
  }
  const item = picks[active];
  if (item === undefined) {
    return false;
  }
  event.preventDefault();
  pick(item);
  return true;
}
