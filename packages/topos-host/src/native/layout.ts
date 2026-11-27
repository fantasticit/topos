import type { ToposHost } from '../host.js';
import {
  readLocalDocument,
  updateLocalDocument,
  objectOf,
  onlyKeys,
  revisionOf,
  requireRevision,
} from '../local-document.js';
import { assertRestartAllowed } from '../restart-readiness.js';
import { nativeError } from './window-registry.js';

export type LayoutNode =
  | { kind: 'pane'; surfaceRef: string }
  | { kind: 'split'; axis: 'x' | 'y'; ratios: number[]; children: LayoutNode[] };
interface LayoutDocument {
  schemaVersion: 1;
  revision: number;
  root: LayoutNode | null;
  previous: LayoutNode | null;
}
const file = 'desktop-window-layout.json';
const initial = (): LayoutDocument => ({
  schemaVersion: 1,
  revision: 0,
  root: null,
  previous: null,
});
function nodeOf(raw: unknown, seen: Set<string>, depth = 0): LayoutNode | null {
  if (raw === null) {
    return null;
  }
  const value = objectOf(raw);
  if (depth > 8 || seen.size >= 32) {
    return nativeError('LAYOUT_TOO_LARGE', '布局超出支持范围。请减少工作面后重试。');
  }
  if (value.kind === 'pane') {
    onlyKeys(value, ['kind', 'surfaceRef']);
    const ref = value.surfaceRef;
    if (typeof ref !== 'string' || !/^[a-zA-Z0-9._:-]{1,128}$/.test(ref) || seen.has(ref)) {
      return nativeError('INVALID_LAYOUT', '内容位置无效或重复。请重新打开内容后重试。');
    }
    seen.add(ref);
    return { kind: 'pane', surfaceRef: ref };
  }
  onlyKeys(value, ['kind', 'axis', 'ratios', 'children']);
  if (
    value.kind !== 'split' ||
    !['x', 'y'].includes(String(value.axis)) ||
    !Array.isArray(value.children) ||
    value.children.length < 2 ||
    value.children.length > 4 ||
    !Array.isArray(value.ratios) ||
    value.ratios.length !== value.children.length ||
    value.ratios.some((v) => typeof v !== 'number' || !Number.isFinite(v) || v < 0.1 || v > 0.9) ||
    Math.abs(value.ratios.reduce((sum, v) => sum + Number(v), 0) - 1) > 0.000001
  ) {
    return nativeError('INVALID_LAYOUT', '分屏比例无效。请重新调整布局。');
  }
  const children = value.children.map((v) => nodeOf(v, seen, depth + 1));
  if (children.some((v) => v === null)) {
    return nativeError('INVALID_LAYOUT', '分屏内容不能为空。请重新调整布局。');
  }
  return {
    kind: 'split',
    axis: value.axis as 'x' | 'y',
    ratios: value.ratios as number[],
    children: children as LayoutNode[],
  };
}
function decode(raw: unknown): LayoutDocument {
  const value = objectOf(raw);
  onlyKeys(value, ['schemaVersion', 'revision', 'root', 'previous']);
  if (value.schemaVersion !== 1) {
    return nativeError('LAYOUT_VERSION_UNSUPPORTED', '布局版本暂不支持。请更新应用。');
  }
  return {
    schemaVersion: 1,
    revision: revisionOf(value.revision),
    root: nodeOf(value.root, new Set()),
    previous: nodeOf(value.previous, new Set()),
  };
}
export function readWindowLayout(host: ToposHost) {
  return readLocalDocument(host, file, decode, initial);
}
export function updateWindowLayout(
  host: ToposHost,
  revision: number,
  action: 'save' | 'reset' | 'undo',
  raw?: unknown,
) {
  assertRestartAllowed(host);
  return updateLocalDocument(host, file, decode, initial, (current) => {
    assertRestartAllowed(host);
    requireRevision(current.revision, revision);
    let root = current.previous;
    if (action === 'reset') {
      root = null;
    }
    if (action === 'save') {
      root = nodeOf(raw, new Set());
    }
    return {
      schemaVersion: 1 as const,
      revision: current.revision + 1,
      root,
      previous: current.root,
    };
  });
}
