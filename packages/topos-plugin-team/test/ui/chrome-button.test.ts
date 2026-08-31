import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, it } from 'vitest';
it('团队按钮样式保持边框宽度，悬停不会改变盒模型', () => {
  const css = readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src/ui/team-board.module.css'),
    'utf8',
  );
  expect(/border:\s*(0|none)\b/.test(css)).toBe(false);
});
