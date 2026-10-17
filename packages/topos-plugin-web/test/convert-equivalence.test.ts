import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { convertHtml } from '@/convert-core';

type Fixture = { name: string; html: string; markdown: string };

// 夹具由未打补丁的生产 convertHtml 生成；只固化输出，不在测试中复制转换配置。
const fixtures = JSON.parse(
  readFileSync(new URL('./convert-equivalence.json', import.meta.url), 'utf8'),
) as Fixture[];

describe('Turndown 补丁的输出等价性', () => {
  for (const fixture of fixtures) {
    it(`${fixture.name} 与原版逐字节一致`, () => {
      expect(convertHtml(fixture.html)).toBe(fixture.markdown);
    });
  }
});
