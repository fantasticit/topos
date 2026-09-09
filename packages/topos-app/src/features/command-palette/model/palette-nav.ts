import type { PaletteGroup, PaletteItem } from './palette-types.js';

/**
 * 方向键走的那条线：**把分组拍平，吸底那一组接在最后**。
 *
 * 分组标题不在这条线上（它们不可选中，`role="presentation"`），禁用的行**在**：
 * 一条按不动的命令仍要能被读屏读到并说出原因，只是回车不生效（UX-08）。
 */
export function flattenItems(
  groups: readonly PaletteGroup[],
  extras: readonly PaletteItem[],
): readonly PaletteItem[] {
  return [...groups.flatMap((group) => group.items), ...extras];
}

/**
 * 上下移动一行。**到头不回绕**——回绕会让"一直按下箭头"变成一个没有尽头的圈，
 * 用户失去"我已经到底了"这个反馈。
 */
export function moveSelection(
  items: readonly PaletteItem[],
  currentId: string | undefined,
  delta: number,
): string | undefined {
  if (items.length === 0) {
    return undefined;
  }
  const at = items.findIndex((item) => item.id === currentId);
  if (at < 0) {
    return delta > 0 ? items[0]?.id : items[items.length - 1]?.id;
  }
  const next = Math.min(Math.max(at + delta, 0), items.length - 1);
  return items[next]?.id;
}

/** 跳到上一组／下一组的第一行；吸底那一组也算一组。到头停住，同样不回绕。 */
export function jumpGroup(
  groups: readonly PaletteGroup[],
  extras: readonly PaletteItem[],
  currentId: string | undefined,
  delta: number,
): string | undefined {
  const blocks = [
    ...groups.map((group) => group.items),
    ...(extras.length > 0 ? [extras] : []),
  ].filter((items) => items.length > 0);
  const at = blocks.findIndex((items) => items.some((item) => item.id === currentId));
  if (at < 0) {
    return blocks[0]?.[0]?.id;
  }
  const next = Math.min(Math.max(at + delta, 0), blocks.length - 1);
  return blocks[next]?.[0]?.id;
}

/**
 * `Esc` 该退哪一层。
 *
 * **一层一次，不越级**（design.md D9）：面板本身已经是一层浮层，行内动作表、正在跑的
 * 慢查询、输入框里的字各算一层。合并任何两层，用户都会不知道这一下撤销的是什么。
 */
export type EscapeStep = 'close-actions' | 'cancel-pending' | 'clear-query' | 'close';

export function escapeStep(state: {
  readonly actionsOpen: boolean;
  readonly pending: boolean;
  readonly query: string;
}): EscapeStep {
  if (state.actionsOpen) {
    return 'close-actions';
  }
  if (state.pending) {
    return 'cancel-pending';
  }
  // 只剩空白的输入等于没有输入：让用户为了关掉面板先按一下清空一串看不见的空格，是刁难。
  return state.query.trim() === '' ? 'close' : 'clear-query';
}
