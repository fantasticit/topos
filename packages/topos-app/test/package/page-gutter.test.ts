/**
 * **页面四周那一圈留白，只许有一个来源。**
 *
 * 用户原话：「智能体页和扩展页的上下左右间距和我的文件页不一致。」
 *
 * ## 根因不是那三个数，是它们各有各的出处
 *
 * 出事的时候，"页边距"这件事在这个仓库里同时有三份真相：
 *
 *   1. `--space-page-inline`（`clamp(28px, 4vw, 56px)`）——「我的文件」那一档；
 *   2. `--space-pane-inline`（20px）——为"自带分栏的工作台"另立的一格，扩展页吃它；
 *   3. `padding: 24px 34px 0`——智能体页两个都没吃，自己编了一个 34px。
 *
 * 三份都"有道理"，而**没有任何一条机检拦得住**：既有的守卫各扫一条特定声明
 *（`.ant-tabs-nav` 的 `margin-bottom`、标题带的 `padding-block`），
 * 「又有人自己编了一个页边距」不在它们任何一条的射程里。
 *
 * ## 这一份判什么
 *
 * 判**名字**，不判数字：`--space-page-inline` 是个 `clamp()`，屏幕多宽它就是多少，
 * 写死一个像素数的用例第一次换视口就误红。屏幕上那一圈真的对齐没有，由
 * `test/integration/tab-body-rhythm.browser.test.ts` 的「宿主一级页面的最终几何」在真
 * 浏览器里量。
 *
 * 只扫这个包自己的目录：跨包读别人的目录常量违反包边界（CLAUDE.md），
 * 插件那两侧各有自己那份同形的守卫。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

/** 页边距那个名字。整个仓库只许有这一个。 */
const TOKEN = 'var(--space-page-inline)';

function cssFiles(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return cssFiles(full);
    }
    return entry.isFile() && entry.name.endsWith('.css') ? [full] : [];
  });
}

function sheet(file: string): string {
  return readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '');
}

/**
 * 一条规则的左右内边距，写了几种形态就认几种。
 *
 * 简写要按 CSS 自己的规则拆：一个值四边同取、两个值取第二段、三个值取第二段、
 * 四个值取右与左。只认 `padding-inline` 一种形态的守卫会被一句 `padding: 0 34px`
 * 从底下绕过去——那正是这次出事的写法。
 */
function inlinePaddings(block: string): readonly string[] {
  const found: string[] = [];
  for (const match of block.matchAll(
    /(?:^|[;{\s])padding(-inline|-left|-right)?\s*:\s*([^;}]+)/gu,
  )) {
    const property = match[1] ?? '';
    const parts = (match[2] ?? '').trim().split(/\s+(?![^(]*\))/u);
    if (property === '-left' || property === '-right') {
      found.push(parts[0] ?? '');
    } else if (property === '-inline') {
      found.push(parts[0] ?? '', parts[1] ?? parts[0] ?? '');
    } else if (parts.length === 1) {
      found.push(parts[0] ?? '', parts[0] ?? '');
    } else if (parts.length === 4) {
      found.push(parts[1] ?? '', parts[3] ?? '');
    } else {
      found.push(parts[1] ?? '', parts[1] ?? '');
    }
  }
  return found;
}

/** 选择器匹配得上的每一条规则（含媒体查询与容器查询里的覆盖）。 */
function rulesFor(text: string, selector: RegExp): readonly string[] {
  const blocks: string[] = [];
  for (const match of text.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    if (selector.test(match[1] ?? '')) {
      blocks.push(match[2] ?? '');
    }
  }
  return blocks;
}

describe('页面四周那一圈留白', () => {
  /**
   * **页边距这件事只许有一个名字。**
   *
   * 并存的第二个 token 是这次出事的一半：`--space-pane-inline` 当初是为"自带分栏的
   * 工作台"立的一格，理由写得也不算错——可它一立，屏幕上就有了两档页边距，而
   * 用户在两页之间来回。
   *
   * 变异：在 `tokens.css` 里加回一格 `--space-pane-inline: 20px`，这一条红。
   */
  it('页边距这一族只有一个 token', () => {
    const names = new Set<string>();
    for (const file of cssFiles(SRC)) {
      for (const match of sheet(file).matchAll(/--space-[a-z-]*-inline\b/gu)) {
        names.add(match[0]);
      }
    }

    expect(names.size, '一处都没扫到，这条守卫等于没跑').toBeGreaterThan(0);
    expect([...names]).toEqual(['--space-page-inline']);
  });

  /**
   * **一级路由页的正文容器，左右取那个 token。**
   *
   * 这一层（`layout.module.css` 的 `.body`）是「我的文件」「扩展页」「插件」
   * 与隔离 Surface 共用的那一档——页边距出在这里，不出在各页里。
   *
   * 旁路允许存在，但只许把这一段**整个收成 0**（对话与 `layout: 'workbench'`
   * 那两档由页面自己出），不许换成另一个数：换一个数就是又编了一档页边距。
   *
   * 变异：把 `.body` 的中段改成 `34px`，这一条红。
   */
  it('正文容器那一层的左右只取那个 token，旁路只许收成 0', () => {
    const text = sheet(path.join(SRC, 'shared/ui/layout.module.css'));
    // `.body` 连同它那几个旁路（`.bodyTranscript` / `.bodyWorkbench` / …）一起扫。
    const values = rulesFor(text, /\.body/u).flatMap((block) => inlinePaddings(block));

    expect(values.length, '一条都没扫到，这条守卫等于没跑').toBeGreaterThan(0);
    expect(values.filter((value) => value !== TOKEN && value !== '0')).toEqual([]);
    // 至少有一处真的取了那个 token，否则"全收成 0"也能骗过上面那一条。
    expect(values).toContain(TOKEN);
  });

  /**
   * **工作栏上那个标题与它下面那一栏内容落在同一条左边界上。**
   *
   * 标题由工作栏画、内容由正文容器画，两处各写一个数迟早差那么几个像素。
   *
   * 变异：把 `.content[data-workbar-content-layout='pane']` 的 `padding-inline`
   * 改成 `20px`，这一条红。
   */
  it('工作栏上那个页标题吃的是同一个 token', () => {
    const text = sheet(path.join(SRC, 'app/shell/app-workbar.module.css'));
    const values = rulesFor(text, /\.content\[data-workbar-content-layout='pane'\]/u).flatMap(
      (block) => inlinePaddings(block),
    );

    expect(values.length, '一条都没扫到，这条守卫等于没跑').toBeGreaterThan(0);
    expect(values.filter((value) => value !== TOKEN)).toEqual([]);
  });
});
