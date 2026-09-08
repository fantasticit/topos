import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { expect, it } from 'vitest';

import { BUNDLED_SKILLS_DIR } from '@/index';

const EXPECTED = [
  'apple-notes',
  'gmail',
  'humanizer',
  'minimax-docx',
  'minimax-pdf',
  'minimax-xlsx',
  'multi-search-engine',
  'nano-banana-pro',
  'web-access',
  'web-scraper',
];

it('十份技能完整分发，正文、脚本和参考文件均在导入清单中', () => {
  expect(readdirSync(BUNDLED_SKILLS_DIR).sort()).toEqual(EXPECTED);
  const files = JSON.parse(
    readFileSync(path.resolve(import.meta.dirname, 'imported-files.json'), 'utf8'),
  ) as string[];
  expect(files.length).toBeGreaterThan(140);
  expect(files.filter((file) => !existsSync(path.join(BUNDLED_SKILLS_DIR, file)))).toEqual([]);
  for (const name of EXPECTED) {
    const body = readFileSync(path.join(BUNDLED_SKILLS_DIR, name, 'SKILL.md'), 'utf8');
    expect(body).toContain(`name: ${name}`);
  }
});

it('展示清单只保存可移植信息，五份声明头像都随包分发', () => {
  const avatars: string[] = [];
  for (const name of EXPECTED) {
    const root = path.join(BUNDLED_SKILLS_DIR, name);
    const meta = JSON.parse(readFileSync(path.join(root, 'skill.json'), 'utf8')) as Record<
      string,
      string
    >;
    expect(Object.keys(meta).sort()).toEqual(
      meta.avatar === undefined
        ? ['description', 'displayName']
        : ['avatar', 'description', 'displayName'],
    );
    if (meta.avatar !== undefined) {
      avatars.push(name);
      expect(existsSync(path.join(root, meta.avatar))).toBe(true);
    }
    expect(existsSync(path.join(root, '_skillhub_meta.json'))).toBe(false);
  }
  expect(avatars).toEqual([
    'apple-notes',
    'minimax-docx',
    'minimax-pdf',
    'minimax-xlsx',
    'web-access',
  ]);
});
