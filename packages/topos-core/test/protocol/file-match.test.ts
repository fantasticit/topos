import { describe, expect, it } from 'vitest';

import { fileMatchScore, rankFileMatches } from '@/protocol/file-match.js';

const rows = [
  { name: 'index.ts', path: 'src/utils/index.ts' },
  { name: 'composer.ts', path: 'src/composer.ts' },
  { name: 'readme.md', path: 'docs/composer/readme.md' },
  { name: 'app-composer.tsx', path: 'src/ui/app-composer.tsx' },
  { name: 'unrelated.txt', path: 'notes/unrelated.txt' },
];

describe('文件引用的模糊匹配与相关度排序', () => {
  it('名字完全命中 > 名字前缀 > 名字包含 > 只有路径包含，匹配不到的不列出', () => {
    const ranked = rankFileMatches(rows, 'composer', (row) => row);
    expect(ranked.map((row) => row.path)).toEqual([
      'src/composer.ts',
      'src/ui/app-composer.tsx',
      'docs/composer/readme.md',
    ]);
  });

  it('字符按顺序出现即算模糊命中（跳字），大小写不敏感', () => {
    expect(fileMatchScore('acmp', 'app-composer.tsx', 'src/ui/app-composer.tsx')).toBeDefined();
    expect(fileMatchScore('ACOMP', 'app-composer.tsx', 'src/ui/app-composer.tsx')).toBeDefined();
    expect(fileMatchScore('pmoc', 'app-composer.tsx', 'src/ui/app-composer.tsx')).toBeUndefined();
  });

  it('连续命中排在零散命中之前；同分时路径短的在前', () => {
    const ranked = rankFileMatches(
      [
        { name: 'a-b-c-d.ts', path: 'x/a-b-c-d.ts' },
        { name: 'abcd.ts', path: 'deep/er/abcd.ts' },
        { name: 'abcd.ts', path: 'abcd.ts' },
      ],
      'abcd',
      (row) => row,
    );
    expect(ranked.map((row) => row.path)).toEqual(['abcd.ts', 'deep/er/abcd.ts', 'x/a-b-c-d.ts']);
  });

  it('空查询全部保留并保持原有次序', () => {
    expect(rankFileMatches(rows, '  ', (row) => row)).toEqual(rows);
  });
});
