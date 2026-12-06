/**
 * **金额里的 `$` 不是公式**（U04）。
 *
 * `remark-math` 把任意一对单个 `$` 之间的文字认成行内公式。中文回复里写价格是常事：
 * 「上月花了 $5 和 $10」会被认成公式 `5 和 `，后半句跟着排版错乱。
 *
 * 判据只有一条，与 Pandoc 同向：**单 `$` 开头紧跟数字、或收尾的 `$` 后面紧跟数字**的，是金额。
 * 命中的节点原样退回成文字（取原文切片，一个字不改）；`$$…$$` 不受影响——没有人这样写价格。
 *
 * 只认节点上的 `position`：Streamdown 按块解析，每一块的偏移相对于它自己那段原文，与
 * 这里拿到的 `file.value` 同源。
 */
interface MathNode {
  readonly type: string;
  readonly value?: string;
  readonly position?:
    | {
        readonly start: { readonly offset?: number | undefined };
        readonly end: { readonly offset?: number | undefined };
      }
    | undefined;
  children?: MathNode[];
}

function rawOf(node: MathNode, source: string): string | undefined {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  return start === undefined || end === undefined ? undefined : source.slice(start, end);
}

function isCurrency(node: MathNode, source: string): boolean {
  const raw = rawOf(node, source);
  if (raw === undefined || raw.startsWith('$$')) {
    return false;
  }
  const after = source.charAt(node.position?.end.offset ?? 0);
  return /^\$\d/u.test(raw) || /\d/u.test(after);
}

function revertCurrency(node: MathNode, source: string): void {
  if (node.children === undefined) {
    return;
  }
  node.children = node.children.map((child) => {
    if (child.type === 'inlineMath' && isCurrency(child, source)) {
      return { type: 'text', value: rawOf(child, source) ?? '' };
    }
    revertCurrency(child, source);
    return child;
  });
}

export function remarkCurrencyDollar(): (tree: MathNode, file: { value?: unknown }) => void {
  return (tree, file) => revertCurrency(tree, String(file.value ?? ''));
}
