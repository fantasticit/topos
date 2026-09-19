import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

/**
 * **页签线到正文那一笔，只许有一个名字。**
 *
 * 规则写在 `rules/ux-design-principles.md`。用户两次点名同一件事：页签那条下沿线
 * 与下面第一件东西之间的留白，各页各不相同；而正文里那个分组的组头，上下两侧
 * 也不等距——读起来像「组头贴着线、又浮在卡片上方」。
 *
 * ## 判的是名字，不是数字
 *
 * 判「两处的值碰巧相等」挡不住下一个人把其中一处改成 18px：那时两个数都还是数，
 * 用例照样绿。判「取的是同一个 token」才挡得住——要改就只能改 token 本身，
 * 而那一改是全局的、看得见的。
 *
 * 只扫这个包自己的目录：跨包读别人的目录常量违反包边界（CLAUDE.md），
 * 宿主那一侧由 `topos-app/test/package/tab-body-rhythm.test.ts` 看着。
 */
const TOKEN = 'var(--space-tab-body)';

function cssFiles(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return cssFiles(full);
    }
    return entry.isFile() && entry.name.endsWith('.css') ? [full] : [];
  });
}

/** 一条 `.ant-tabs-nav { … margin-bottom: X }`，连同它所在的文件。 */
interface NavGap {
  readonly file: string;
  readonly value: string;
}

function navGaps(): readonly NavGap[] {
  const found: NavGap[] = [];
  for (const file of cssFiles(SRC)) {
    const text = readFileSync(file, 'utf8');
    const blocks = text.matchAll(/\.ant-tabs-nav\b[^{]*\{([^}]*)\}/gu);
    for (const block of blocks) {
      const gap = /margin-bottom\s*:\s*([^;]+);/u.exec(block[1] ?? '');
      if (gap?.[1] !== undefined) {
        found.push({ file: path.relative(SRC, file), value: gap[1].trim() });
      }
    }
  }
  return found;
}

describe('页签线到正文的那一笔', () => {
  it('每一处页签容器都取同一个 token，不写字面数值', () => {
    const gaps = navGaps();

    expect(gaps.length, '一处都没扫到，这条守卫等于没跑').toBeGreaterThan(0);
    expect(gaps.filter((gap) => gap.value !== TOKEN)).toEqual([]);
  });
});
