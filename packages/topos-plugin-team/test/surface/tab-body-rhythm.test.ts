import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const SURFACE = path.join(SRC, 'surface');

/**
 * **页签正文是一个单列栈，行距恒为 `--space-tab-body`。**
 *
 * 用户三次点名同一件事，最后一次的原话是「所有的 tab 与下方卡片的高度都不一样」。
 * 前两次没治好，是因为**约束立错了层**：从前只判 `.ant-tabs-nav { margin-bottom }`,
 * 也就是只管「页签线到正文第一个元素」那一笔，而正文**内部**各段仍旧各写各的
 * margin（组头 `22px / 8px`、运行时那一档 `gap: 18px`）。数值改一处，另一处照样歪。
 *
 * 治法是把行距收进容器：正文根声明一次 `gap`，页签线 → 引导语 → 组头 → 第一张卡片
 * 自动等距，各段**不许再自己写纵向 margin**。这三条判的就是这件事：
 *
 *  1. 页签线到正文那一笔取同一个 token；
 *  2. 三档正文共用的那个根类是单列栈，且行距取同一个 token；
 *  3. 正文里那几段没有自己写死的纵向留白。
 *
 * ## 判的是名字，不是数字
 *
 * 判「两处的值碰巧相等」挡不住下一个人把其中一处改成 18px：那时两个数都还是数，
 * 用例照样绿。判「取的是同一个 token」才挡得住——要改就只能改 token 本身，
 * 而那一改是全局的、看得见的。
 *
 * 只扫这个包自己的目录：跨包读别人的目录常量违反包边界（CLAUDE.md）。宿主那一侧由
 * `topos-app/test/package/tab-body-rhythm.test.ts` 看着，定时任务那一侧由
 * `topos-plugin-automation/test/surface/tab-body-rhythm.test.ts` 看着。
 */
const TOKEN = 'var(--space-tab-body)';

/** 页签正文的三档。两张表单（`custom` / `team-builder`）不在此列——它们是表，不是栈。 */
const TAB_BODIES = new Set(['catalog', 'teams', 'external']);

/**
 * 「段」最深到第二层：一节的壳，加那一节的组头。再往里是卡片与行的内部，
 * 它们的留白是卡片自己的语法，不是页签正文的节奏。
 */
const SECTION_DEPTH = 2;

function filesUnder(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      return filesUnder(full);
    }
    return [full];
  });
}

function cssFiles(): readonly string[] {
  return filesUnder(SRC).filter((file) => file.endsWith('.css'));
}

function surfaceSources(): readonly ts.SourceFile[] {
  return filesUnder(SURFACE)
    .filter((file) => file.endsWith('.tsx'))
    .map((file) =>
      ts.createSourceFile(
        file,
        readFileSync(file, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      ),
    );
}

/** 一条 `.ant-tabs-nav { … margin-bottom: X }`，连同它所在的文件。 */
interface NavGap {
  readonly file: string;
  readonly value: string;
}

function navGaps(): readonly NavGap[] {
  const found: NavGap[] = [];
  for (const file of cssFiles()) {
    const text = readFileSync(file, 'utf8');
    for (const block of text.matchAll(/\.ant-tabs-nav\b[^{]*\{([^}]*)\}/gu)) {
      const gap = /margin-bottom\s*:\s*([^;]+);/u.exec(block[1] ?? '');
      if (gap?.[1] !== undefined) {
        found.push({ file: path.relative(SRC, file), value: gap[1].trim() });
      }
    }
  }
  return found;
}

function jsxAttributes(node: ts.Node): ts.JsxAttributes | undefined {
  if (ts.isJsxSelfClosingElement(node)) {
    return node.attributes;
  }
  return ts.isJsxOpeningElement(node) ? node.attributes : undefined;
}

/** 这个 JSX 标签上 `data-collaboration-view` 写的是哪一档。 */
function viewKeyOf(node: ts.Node): string | undefined {
  for (const attribute of jsxAttributes(node)?.properties ?? []) {
    if (
      ts.isJsxAttribute(attribute) &&
      attribute.name.getText() === 'data-collaboration-view' &&
      attribute.initializer !== undefined &&
      ts.isStringLiteral(attribute.initializer)
    ) {
      return attribute.initializer.text;
    }
  }
  return undefined;
}

/** 这个标签身上挂的 `styles.X` 有哪些（`className={`${styles.a} ${styles.b}`}` 也算）。 */
function classesOf(node: ts.Node): readonly string[] {
  const attributes = jsxAttributes(node);
  if (attributes === undefined) {
    return [];
  }
  const found: string[] = [];
  for (const attribute of attributes.properties) {
    if (ts.isJsxAttribute(attribute) && attribute.name.getText() === 'className') {
      for (const hit of (attribute.initializer?.getText() ?? '').matchAll(
        /styles\.([A-Za-z][A-Za-z0-9_]*)/gu,
      )) {
        found.push(hit[1] as string);
      }
    }
  }
  return found;
}

/**
 * 三档正文里那几个类，按层分开收：
 *
 *  - `roots`：正文根本身；
 *  - `shells`：根的直接子元素，也就是「一节」的壳——**行距归它们管**；
 *  - `sections`：根往下最多两层，组头也在内——**纵向 margin 一个都不许有**。
 *
 * 再往里是卡片与行的内部（`.teamRow` 的 `gap: 4px` 是它两列之间的横向间距），
 * 那些留白是卡片自己的语法，不是页签正文的节奏，收进来只会得到假阳性。
 */
interface BodyClasses {
  readonly roots: ReadonlySet<string>;
  readonly shells: ReadonlySet<string>;
  readonly sections: ReadonlySet<string>;
}

function tabBodyClasses(): BodyClasses {
  const roots = new Set<string>();
  const shells = new Set<string>();
  const sections = new Set<string>();
  const collect = (node: ts.Node, depth: number): void => {
    if (depth > SECTION_DEPTH) {
      return;
    }
    const isElement = ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node);
    const tag = ts.isJsxElement(node) ? node.openingElement : node;
    if (isElement) {
      for (const name of classesOf(tag)) {
        sections.add(name);
        if (depth === 1) {
          shells.add(name);
        }
      }
    }
    ts.forEachChild(node, (child) => collect(child, isElement ? depth + 1 : depth));
  };
  for (const source of surfaceSources()) {
    const visit = (node: ts.Node): void => {
      const tag = ts.isJsxElement(node) ? node.openingElement : node;
      if (TAB_BODIES.has(viewKeyOf(tag) ?? '')) {
        for (const name of classesOf(tag)) {
          roots.add(name);
        }
        ts.forEachChild(node, (child) => collect(child, 1));
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { roots, shells, sections };
}

/** 某个类那几块规则里的声明，合成一份 `属性 → 值`（后写的赢，与 CSS 同序）。 */
function declarationsOf(className: string): Readonly<Record<string, string>> {
  const merged: Record<string, string> = {};
  for (const file of cssFiles()) {
    const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '');
    for (const block of text.matchAll(
      new RegExp(String.raw`(?:^|[,{}])\s*\.${className}\s*\{([^}]*)\}`, 'gu'),
    )) {
      for (const line of (block[1] ?? '').split(';')) {
        const [property, ...rest] = line.split(':');
        if (rest.length > 0) {
          merged[(property ?? '').trim()] = rest.join(':').trim();
        }
      }
    }
  }
  return merged;
}

/** 这条值是不是「零」——`margin: 0` 不制造行距，不算违规。 */
function isZero(value: string): boolean {
  return value.split(/\s+/u).every((part) => /^0[a-z%]*$/u.test(part));
}

const VERTICAL_MARGINS = ['margin', 'margin-top', 'margin-bottom', 'margin-block'];

describe('页签正文的节奏', () => {
  it('页签线到正文那一笔取同一个 token，不写字面数值', () => {
    const gaps = navGaps();

    expect(gaps.length, '一处都没扫到，这条守卫等于没跑').toBeGreaterThan(0);
    expect(gaps.filter((gap) => gap.value !== TOKEN)).toEqual([]);
  });

  /**
   * **正文根是一个单列栈，行距只有一处定义。**
   *
   * 三档共用同一个根类，那个类声明 `flex-direction: column` 与 `gap`。少了这一条，
   * 各段又会回到「自己写 margin」的老路——那正是前两次没改好的根因。
   */
  it('三档正文共用一个根类，它是取同一个 token 的单列栈', () => {
    const { roots } = tabBodyClasses();

    expect([...roots], '三档正文的根类不止一个，行距就不止一处').toHaveLength(1);
    const rules = declarationsOf([...roots][0] as string);
    expect(rules['flex-direction']).toBe('column');
    expect(rules['row-gap'] ?? rules['gap']).toBe(TOKEN);
  });

  /**
   * **正文里各段不自己写纵向留白。**
   *
   * 写了就等于同一段间距有两个主人：容器给一份、段自己再给一份，屏幕上两页永远对不齐。
   * 段自己那份 `gap`（它自己也是一个栈）同样只许取这个 token。
   */
  it('正文里各段不写纵向 margin，自己那层栈也取同一个 token', () => {
    const { roots, shells, sections } = tabBodyClasses();
    const offenders: string[] = [];
    for (const name of [...roots, ...sections]) {
      const rules = declarationsOf(name);
      for (const property of VERTICAL_MARGINS) {
        const value = rules[property];
        if (value !== undefined && !isZero(value)) {
          offenders.push(`.${name} { ${property}: ${value} }`);
        }
      }
    }
    /* 一节的壳自己也是一个栈时，它那份行距只许是同一个 token。 */
    for (const name of shells) {
      const rules = declarationsOf(name);
      const gap = rules['row-gap'] ?? rules['gap'];
      if (gap !== undefined && gap !== TOKEN) {
        offenders.push(`.${name} { gap: ${gap} }`);
      }
    }

    expect(sections.size, '一段都没扫到，这条守卫等于没跑').toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });
});
