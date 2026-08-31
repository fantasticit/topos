import { describe, expect, it } from 'vitest';
import { terminalWidth } from '@/terminal-width.js';

describe('终端列宽', () => {
  it.each([
    ['', 0],
    ['list <id>', 9],
    ['show <标识>', 11],
    ['--名 name', 9],
  ] as const)('%s 占 %s 列', (text, width) => {
    expect(terminalWidth(text)).toBe(width);
  });
});
