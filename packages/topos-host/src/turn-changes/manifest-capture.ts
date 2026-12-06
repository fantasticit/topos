/**
 * **不是版本库的工作区**里、不经平台写入端口的一轮：留不下改前内容，只能知道「改没改」。
 *
 * 轮首、轮末各记一份文件清单（路径、大小、修改时刻），两份不同即这一轮改过文件——卡片据此
 * 如实说「无法完整记录，撤销不可用」，而不是假装什么都没发生。清单有上限：工作区大到数不完
 * 时这一轮说不出改没改，按没改处理（不摆一张可能是误报的卡）。
 */
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import type { CapturedTurn } from './observed-capture.js';

const ENTRY_LIMIT = 20_000;
/** 版本控制与依赖目录：体量大、不是用户手写的文件。 */
const SKIPPED = new Set(['.git', 'node_modules']);

async function manifestOf(root: string): Promise<Map<string, string> | undefined> {
  const entries = new Map<string, string>();
  const pending = [root];
  while (pending.length > 0) {
    const dir = pending.pop()!;
    const children = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const child of children) {
      const full = path.join(dir, child.name);
      if (child.isDirectory()) {
        if (!SKIPPED.has(child.name)) {
          pending.push(full);
        }
        continue;
      }
      if (!child.isFile()) {
        continue;
      }
      const info = await stat(full).catch(() => undefined);
      if (info !== undefined) {
        entries.set(full, `${String(info.size)}:${String(info.mtimeMs)}`);
      }
      if (entries.size > ENTRY_LIMIT) {
        return undefined;
      }
    }
  }
  return entries;
}

function differs(left: Map<string, string>, right: Map<string, string>): boolean {
  if (left.size !== right.size) {
    return true;
  }
  for (const [key, value] of left) {
    if (right.get(key) !== value) {
      return true;
    }
  }
  return false;
}

export class ManifestCapture {
  private constructor(
    private readonly root: string,
    private readonly start: Map<string, string>,
  ) {}

  static async begin(root: string): Promise<ManifestCapture | undefined> {
    const start = await manifestOf(root);
    return start === undefined ? undefined : new ManifestCapture(root, start);
  }

  async finish(): Promise<CapturedTurn> {
    const end = await manifestOf(this.root);
    const changed = end !== undefined && differs(this.start, end);
    return { files: [], complete: !changed, changed };
  }
}
