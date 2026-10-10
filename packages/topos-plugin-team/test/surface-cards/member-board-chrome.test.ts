/**
 * **套在 antd 按钮上的成员卡样式不得写 `border: 0 / none`**（自 App `chrome-button.test.tsx` 迁入：
 * 这份样式表随成员卡住进本插件，硬切 C6-6）。antd 6 在 hover 时用 border 简写换颜色，写死 0 的话
 * hover 那一刻边框宽度会跳一下，整行跟着抖。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SHEET = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../src/surface-cards/member-board.module.css',
);

describe('成员卡的按钮样式', () => {
  it('不写 border: 0 / none', () => {
    const css = readFileSync(SHEET, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(/border:\s*(0|none)\b/.test(css)).toBe(false);
  });
});
