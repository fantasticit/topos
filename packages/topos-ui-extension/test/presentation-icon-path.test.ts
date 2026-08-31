import { describe, expect, it } from 'vitest';
import { validPresentationIconPath } from '@/presentation-icon-path.js';

describe('有界图标路径语法', () => {
  it.each([
    'M 0 0 L 2 2 3 3 Z',
    'm.5-.5h2v3l-1-1z',
    'M 0 0 C 1 2 3 4 5 6 S 7 8 9 10 Q 1 2 3 4 T 5 6',
    'M 0 0 A 2 2 0 1 0 4 4 a 2 3 90 0 1 2 2',
    'M 1e2 -1e-2 L 0 0',
  ])('接受合法几何命令 %#', (path) => {
    expect(validPresentationIconPath(path)).toBe(true);
  });

  it.each(['', 'L 1 2', 'M', 'M 0 0 Z 2', 'M 0 0 U 1 2', 'M 0 0 L 2,', 'M ,0 0'])(
    '拒绝不完整命令 %#',
    (path) => {
      expect(validPresentationIconPath(path)).toBe(false);
    },
  );
});
