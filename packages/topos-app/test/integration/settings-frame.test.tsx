/**
 * **设置弹窗的框子不跟着内容走，关闭按钮也不跟着内容跑。**
 *
 * 实测形态：五格的内容高度差得很远——「资料」有热力图和几张排行、「诊断」随失败条数
 * 变长、「称呼」只有一个输入框。而弹窗此前是 `min-height: 560px` + `max-height: 740px`
 * 夹着内容自适应，于是**每切一格整块弹窗就弹一次**；标题与右上角那枚关闭按钮又住在
 * 那块 `overflow-y: auto` 的正文里，跟着一起上下跑，还会被滚出视野。
 *
 * 两条判据分层落：
 *
 *  - **结构**（jsdom 测得了）：头部与滚动内容区是**两个分开的元素**，关闭按钮在头部里、
 *    不在滚动区里；切换五格时这两个节点**始终是同一个 DOM 节点**（没被内容重建、
 *    没被挪进滚动区）。
 *  - **样式源**（jsdom 测不了实际渲染，走源码审计，与 `glass-layout-single-source`
 *    同一路数）：外框有确定高度、**没有**夹着内容的 `min-height` / `max-height`；
 *    滚动落在内容区而不是整块正文上，且滚到底不牵动外层页面。
 *
 * 真正的**观感**（定高之后最矮那格空不空荡、行高对不对）这里测不了，只能靠人眼。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AppSettings } from '@/app/composition/AppSettings.js';
import { initialState } from '@/app/composition/app-state.js';

afterEach(() => {
  cleanup();
});

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

/** 全部设置页都摆出来才谈得上“切换时会不会抖”。 */
const PANES = [
  'user',
  'appearance',
  'pet',
  'shortcuts',
  'model',
  'profile',
  'diagnostics',
] as const;

function openSettings() {
  return render(
    <AppSettings
      scheme={initialState().scheme}
      dispatch={() => undefined}
      models={[]}
      onSaveName={() => undefined}
      onLoadStats={async () => ({}) as never}
      onCheckDoctor={async () => ({}) as never}
      onInspectRun={async () => ({}) as never}
    />,
  );
}

function frameParts() {
  const header = document.querySelector('[data-settings-header]');
  const scroll = document.querySelector('[data-settings-scroll]');
  const close = document.querySelector('[data-close-settings]');
  return { header, scroll, close };
}

function switchTo(pane: string): void {
  fireEvent.click(document.querySelector(`[data-settings-pane="${pane}"]`) as Element);
}

/** 这一格挂在哪个分组下。判据是分组的键，不是组标题的文案。 */
function groupOf(pane: string): string | null | undefined {
  return document
    .querySelector(`[data-settings-pane="${pane}"]`)
    ?.getAttribute('data-settings-pane-group');
}

/** 此刻摆出来的分组，按它们在导航里出现的先后，去重。 */
function renderedGroups(): readonly (string | null)[] {
  return [
    ...new Set(
      [...document.querySelectorAll('[data-settings-pane-group]')].map((one) =>
        one.getAttribute('data-settings-pane-group'),
      ),
    ),
  ];
}

describe('设置弹窗：头部钉住，内容自己滚', () => {
  it('遮罩覆盖应用工作栏时仍保留窗口拖拽区', () => {
    openSettings();
    const overlay = document.querySelector('[data-overlay="settings"]');
    const dragRegions = overlay?.querySelectorAll('[data-tauri-drag-region]');

    expect(dragRegions).toHaveLength(1);
    expect(dragRegions?.[0]?.closest('aside')).not.toBeNull();
    expect(dragRegions?.[0]?.querySelector('button')).toBeNull();
  });

  it('左侧目录只保留一级标题，并把诊断放在最后', () => {
    render(
      <AppSettings
        scheme={initialState().scheme}
        dispatch={() => undefined}
        models={[]}
        onSaveName={() => undefined}
        onLoadStats={async () => ({}) as never}
        onCheckDoctor={async () => ({}) as never}
        onInspectRun={async () => ({}) as never}
        memory={{} as never}
      />,
    );
    const items = [...document.querySelectorAll('[data-settings-pane]')];

    expect(items.map((one) => one.getAttribute('data-settings-pane'))).toEqual([
      'user',
      'appearance',
      'pet',
      'shortcuts',
      'model',
      'memory',
      'profile',
      'diagnostics',
    ]);
    expect(items.every((one) => one.querySelector('small') === null)).toBe(true);
  });

  it('左侧按分组摆，已归档任务自成一组、不与偏好项混在一起', () => {
    render(
      <AppSettings
        scheme={initialState().scheme}
        dispatch={() => undefined}
        models={[]}
        onSaveName={() => undefined}
        onLoadStats={async () => ({}) as never}
        onCheckDoctor={async () => ({}) as never}
        onInspectRun={async () => ({}) as never}
        memory={{} as never}
        archived={{} as never}
        security={{} as never}
      />,
    );

    // 「已归档任务」是内容不是偏好项：它自己一组，与「通用」「外观」分得开。
    expect(groupOf('archived')).toBe('archived');
    expect(groupOf('user')).toBe(groupOf('appearance'));
    expect(groupOf('archived')).not.toBe(groupOf('user'));
    expect(groupOf('security')).toBe(groupOf('diagnostics'));
    // 摆出来的每一组都恰好有一处组标题，且标题的先后与分组的先后一致。
    expect(
      [...document.querySelectorAll('[data-settings-group]')].map((one) =>
        one.getAttribute('data-settings-group'),
      ),
    ).toEqual(renderedGroups());
    // 「已归档」整组在最后：平时不去、要找东西才去的那一组，不该把配置项劈开。
    expect(renderedGroups().at(-1)).toBe('archived');
  });

  it('左栏上写着字的只有组标题与每一格，最上面不再顶着第二个「设置」', () => {
    openSettings();
    const column = document.querySelector('[data-overlay="settings"] aside') as Element;
    const labelled = [...column.children].filter(
      (one) => (one.textContent ?? '').trim().length > 0,
    );

    /*
     * 弹窗自己已经叫「设置」，左栏第一行再写一遍是同一个词说两遍——而且那一行与组标题
     * 长得一模一样，读者会把它当成一个组的名字，然后发现它下面直接跟着另一个组标题。
     * 判据落在结构上：**左栏上有字的东西只有两种**，组标题和每一格。
     */
    expect(labelled.length).toBeGreaterThan(0);
    expect(
      labelled.every(
        (one) => one.hasAttribute('data-settings-group') || one.hasAttribute('data-settings-pane'),
      ),
    ).toBe(true);
    expect(labelled[0]?.hasAttribute('data-settings-group')).toBe(true);
  });

  it('全部设置页都摆得出来——不然“切换时抖不抖”这个问题不成立', () => {
    openSettings();

    expect(
      [...document.querySelectorAll('[data-settings-pane]')].map((one) =>
        one.getAttribute('data-settings-pane'),
      ),
    ).toEqual([...PANES]);
  });

  it('头部与滚动内容区是两个分开的元素，关闭按钮住在头部里', () => {
    openSettings();
    const { header, scroll, close } = frameParts();

    expect(header).not.toBeNull();
    expect(scroll).not.toBeNull();
    expect(close).not.toBeNull();
    // 两个平级的兄弟：头部一旦落进滚动区，它就会跟着内容一起被滚走。
    expect(header?.parentElement).toBe(scroll?.parentElement);
    expect(scroll?.contains(header as Node)).toBe(false);
    expect(header?.contains(close as Node)).toBe(true);
    expect(scroll?.contains(close as Node)).toBe(false);
  });

  it('每一格的正文都落在滚动区里，头部一格都不进去', () => {
    openSettings();

    for (const pane of PANES) {
      switchTo(pane);
      const { header, scroll, close } = frameParts();

      expect(scroll?.childElementCount ?? 0).toBeGreaterThan(0);
      expect(scroll?.contains(header as Node)).toBe(false);
      expect(scroll?.contains(close as Node)).toBe(false);
      expect(header?.contains(close as Node)).toBe(true);
    }
  });

  it('切遍全部设置页，头部与关闭按钮始终是同一个节点', () => {
    openSettings();
    switchTo('appearance');
    const first = frameParts();

    for (const pane of PANES) {
      switchTo(pane);
      const now = frameParts();

      expect(now.header).toBe(first.header);
      expect(now.close).toBe(first.close);
      expect(now.scroll).toBe(first.scroll);
    }
  });
});

/** 取一条选择器的声明块。找不到即 `undefined`——调用方据此判"规则没了"。 */
function declarationsOf(css: string, selector: string): string | undefined {
  const at = css.indexOf(selector);
  if (at < 0) {
    return undefined;
  }
  const open = css.indexOf('{', at);
  const close = css.indexOf('}', open);
  return open < 0 || close < 0 ? undefined : css.slice(open + 1, close);
}

/**
 * 这个声明块里有没有这条属性。
 *
 * 前面那个字符类挡住 `min-height` 冒充 `height`：`-` 不在其列。
 */
function hasProperty(block: string, property: string): boolean {
  return new RegExp(`(^|[;{\\s])${property}\\s*:`).test(block);
}

describe('设置弹窗：高度不由内容决定（样式源审计）', () => {
  /*
   * **先把注释剥掉**：这份文件的注释里会引用被改掉的那几条声明（"此前是 …"），
   * 留着它们，审计会把一段说明读成一条生效的规则。
   */
  const css = readFileSync(
    path.join(srcDir, 'app/composition/app-settings.module.css'),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//g, '');

  it('外框给的是确定高度，不是夹着内容的上下限', () => {
    const overlay = declarationsOf(css, '.overlay {');

    expect(overlay).toBeDefined();
    expect(hasProperty(overlay as string, 'height')).toBe(true);
    // 这两条正是抖动的来源：内容在 560～740 之间时，弹窗跟着内容走。
    expect(hasProperty(overlay as string, 'min-height')).toBe(false);
    expect(hasProperty(overlay as string, 'max-height')).toBe(false);
  });

  it('滚动落在内容区上，不落在装着头部的那整块正文上', () => {
    const body = declarationsOf(css, '.body {');
    const content = declarationsOf(css, '.content {');

    expect(body).toBeDefined();
    expect(content).toBeDefined();
    // `.body` 一旦自己滚，头部就在滚动区里——那正是关闭按钮会跑掉的原因。
    expect(hasProperty(body as string, 'overflow-y')).toBe(false);
    expect(hasProperty(content as string, 'overflow-y')).toBe(true);
  });

  it('内容区滚到底不牵动外层页面', () => {
    const content = declarationsOf(css, '.content {');

    expect((content ?? '').includes('overscroll-behavior')).toBe(true);
    expect((content ?? '').includes('contain')).toBe(true);
  });
});
