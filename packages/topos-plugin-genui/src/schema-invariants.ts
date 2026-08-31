import type { GenUiNode } from './types.js';

export function validNodeInvariants(node: GenUiNode, inputIds: Set<string>): boolean {
  if ('id' in node) {
    const sensitive = /password|passwd|secret|token|api.?key|credential|密码|口令|密钥|令牌/i;
    const forbidden = /^(?:__proto__|prototype|constructor)$/;
    if (
      sensitive.test(`${node.id} ${node.label}`) ||
      forbidden.test(node.id) ||
      inputIds.has(node.id)
    ) {
      return false;
    }
    if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(node.id)) {
      return false;
    }
    inputIds.add(node.id);
  }
  switch (node.type) {
    case 'table':
      return node.rows.every((row) => row.length === node.columns.length);
    case 'select':
      return (
        new Set(node.options).size === node.options.length &&
        (node.value === undefined || node.options.includes(node.value))
      );
    case 'slider':
      return validSlider(node);
    case 'quiz':
      return node.options.filter((option) => option.correct).length === 1;
    case 'chart':
      return node.kind !== 'donut' || node.data.every((datum) => datum.value >= 0);
    default:
      return true;
  }
}

export function validSlider(node: Extract<GenUiNode, { type: 'slider' }>): boolean {
  const value = node.value ?? node.min;
  const step = node.step ?? 1;
  const interval = node.max - node.min;
  if (!Number.isFinite(interval) || interval <= 0 || step <= 0) {
    return false;
  }
  const position = (value - node.min) / step;
  const aligned = Number.isFinite(position) && Math.abs(position - Math.round(position)) < 1e-7;
  return aligned && value >= node.min && value <= node.max;
}

export function* walkGenUiNodes(nodes: readonly GenUiNode[]): Generator<GenUiNode> {
  for (const node of nodes) {
    yield node;
    if ('items' in node) {
      yield* walkGenUiNodes(node.items);
    }
    if (node.type === 'tabs') {
      for (const tab of node.tabs) {
        yield* walkGenUiNodes(tab.items);
      }
    }
  }
}
