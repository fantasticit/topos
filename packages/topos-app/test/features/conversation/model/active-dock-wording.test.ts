/**
 * **机检**：面板不得自带一套状态词字面量——状态词只有 `process-names.ts` 的
 * `processState` 一处产出，`ActiveDock.tsx` 只许原样转发 `DockItem.statusLabel`，
 * 不许自己再写一遍「运行中」「已完成」这类词（tasks.md 第 6.3 条）。
 *
 * 用源码文本扫描而不是渲染断言：这条守的是"这个文件里压根没写死这些词"，
 * 不是某次渲染结果长什么样，扫源码比拿几个状态值跑一遍渲染更直接、更不会漏。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { processState } from '@/shared/lib/process-names.js';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../src');

/** `process-names.ts` 认得的全部状态词，逐个反查源码里有没有硬编码同款字面量。 */
const KNOWN_STATUSES = [
  'in_progress',
  'running',
  'done',
  'completed',
  'blocked',
  'failed',
  'interrupted',
  'cancelled',
];

describe('活跃条目浮坞不新造状态措辞', () => {
  it('ActiveDock.tsx 里不出现 processState 产出的任何状态词字面量', () => {
    const src = readFileSync(
      path.join(srcDir, 'features/conversation/ui/activity/ActiveDock.tsx'),
      'utf8',
    );
    for (const status of KNOWN_STATUSES) {
      const label = processState(status);
      expect(src.includes(`'${label}'`) || src.includes(`"${label}"`), label).toBe(false);
    }
  });
});
