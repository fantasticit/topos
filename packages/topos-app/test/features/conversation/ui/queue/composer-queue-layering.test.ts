/**
 * 队列紧贴在输入框上方，桌宠则从输入框里向上溢出；两者在视觉上可以相遇，但队列是
 * 用户已经明确要操作的内容，命中优先级必须更高。jsdom 没有布局/命中测试能力，所以
 * 这里守住形成该优先级的两条 CSS 声明，防止以后整理样式时又退回默认层。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(
  path.resolve(
    testDir,
    '../../../../../src/features/conversation/ui/queue/composer-queue.module.css',
  ),
  'utf8',
);

function declarationBlock(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  const bodyStart = css.indexOf('{', start);
  return css.slice(bodyStart + 1, css.indexOf('}', bodyStart)).replace(/\/\*[\s\S]*?\*\//gu, '');
}

describe('队列与桌宠的命中层级', () => {
  it('让整个队列成为高于输入框与桌宠命中区的 overlay 层', () => {
    const bar = declarationBlock('.bar');

    expect(bar).toMatch(/position:\s*relative\s*;/u);
    expect(bar).toMatch(/z-index:\s*var\(--z-overlay\)\s*;/u);
  });
});
