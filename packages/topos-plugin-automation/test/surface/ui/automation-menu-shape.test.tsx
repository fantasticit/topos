// @vitest-environment jsdom
/**
 * **定时任务编辑页上那三个选择器的落点。**
 *
 * 用户报上来的是两条**几何**缺陷：技能面板被压成一条 22px 的细条，模型面板飞到侧栏上
 * 只剩 82px 露在正文区里。这两条**在 jsdom 里一条都测不出来**——CSS Module 不生效、
 * 没有布局引擎，`getBoundingClientRect()` 恒为全零，坏的和好的长得一模一样。真正的
 * 判据是真浏览器里量出来的那组数字（本轮报告里有修复前后的对照）。
 *
 * 这一份钉的是那半个**结构性事实**，两条：
 *
 * 1. **选择器面板不再嵌在第二层绝对定位包装里。** 那两层里外层没有宽度，而
 *    `SkillPicker` 的 `width: min(360px, 100%)` 取的正是它——面板因此塌成细条。
 * 2. **`ComposerModel` 的方向与对齐由调用方给，缺省不变。** 缺省那一档必须与输入框
 *    工具条今天的行为逐字相同（主界面一个像素都不许动），而编辑页传的必须是另一档。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { emptyAutomationDraft } from '@/surface/model/automation-draft.js';
import { AutomationEditor } from '@/surface/ui/AutomationEditor.js';
import { ComposerModel } from '@topos/ui/features/models/ui/ComposerModel.js';
import { type LaunchpadAsset } from '@topos/ui/features/skill-catalog/model/launchpad-asset.js';
import type { SummonCard } from '@topos/ui/features/skill-catalog/model/summon-catalog.js';
import { type ListedModel } from '@topos/ui/platform/host/contracts/model-listings.js';
import { menuFloatOf } from '@topos/ui/shared/lib/menu-float.js';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

const MODELS: readonly ListedModel[] = [
  {
    id: 'p1',
    channelId: 'c1',
    channelDisplayName: '测试渠道',
    displayName: '甲端点',
    remoteModelId: 'a',
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
    references: [],
  },
];

const SKILLS: readonly LaunchpadAsset[] = [
  { kind: 'skill', id: 'systematic-debugging', workspaceId: 'w1' },
];

const SUMMONS: readonly SummonCard[] = [
  {
    kind: 'expert',
    id: 'researcher',
    lead: 'researcher',
    members: [],
    skills: [],
    source: 'package',
  },
];

function editor() {
  return render(
    <AutomationEditor
      value={emptyAutomationDraft('UTC')}
      workspaces={[]}
      models={MODELS}
      skills={SKILLS}
      summons={SUMMONS}
      onChange={() => undefined}
      onSubmit={() => undefined}
      onConfigureModel={() => undefined}
      onManageSkills={() => undefined}
    />,
  );
}

/** 从资产行数到面板，中间隔着几层元素。 */
function wrapperDepth(row: Element, panel: Element): number {
  let depth = 0;
  for (let node = panel.parentElement; node !== null && node !== row; node = node.parentElement) {
    depth += 1;
  }
  return depth;
}

describe('定时任务编辑页的选择器落点', () => {
  it('技能面板只隔着一层浮层锚点，不是两层绝对定位包装', () => {
    const view = editor();
    fireEvent.click(view.container.querySelector('[data-automation-skills]')!);
    const row = view.container.querySelector('[data-automation-assets]');
    const panel = view.container.querySelector('[data-skill-menu]');
    expect(row).not.toBeNull();
    expect(panel).not.toBeNull();
    expect(wrapperDepth(row!, panel!)).toBe(1);
  });

  it('专家面板同样只隔着一层', () => {
    const view = editor();
    fireEvent.click(view.container.querySelector('[data-automation-summon]')!);
    const row = view.container.querySelector('[data-automation-assets]');
    const panel = view.container.querySelector('[data-summon-menu]');
    expect(panel).not.toBeNull();
    expect(wrapperDepth(row!, panel!)).toBe(1);
  });

  /**
   * 浮层锚点必须**当场说得出自己选了哪一侧**。没量过就不该有面板：那时候画出来的
   * 位置是碰运气得到的，而碰对与碰错在屏幕上长得一样。
   *
   * **这条断言此前是 `side === 'above' || side === 'below'`，而它一条都杀不死**：
   * 把 `menu-float.ts` 里那一行写死成 `'below'`，整份文件照样全绿——标题说的是
   * "带着量出来的那一侧"，断言说的却只是"这个属性是那两个词之一"。现在两个场景各
   * 造一次几何：同一个按钮，上下剩余空间对调，属性必须跟着翻面。
   */
  it('浮层锚点带着量出来的那一侧，而不是一个写死的方向', () => {
    const roomy = liftedEditor({ trigger: { top: 40, bottom: 72 } });
    fireEvent.click(roomy.view.container.querySelector('[data-automation-skills]')!);
    expect(floatSide(roomy.view.container)).toBe('below');
    cleanup();

    const tight = liftedEditor({ trigger: { top: 700, bottom: 732 } });
    fireEvent.click(tight.view.container.querySelector('[data-automation-skills]')!);
    expect(floatSide(tight.view.container)).toBe('above');
  });
});

/* ------------------------------------------------------------------------- *
 * 几何：量出来的那个高度真的用上了
 * ------------------------------------------------------------------------- */

/**
 * **这一节守的是上一轮那三行修复。**
 *
 * 修的是三条真实缺陷（面板塌成 22px、面板飞到侧栏上、面板被滚动容器裁掉底部那排
 * 出口），而修完之后**回归保护是零**：`style={{ left, maxHeight }}` 改成
 * `style={{ left }}`、删掉那两条 CSS 声明，116 条用例一条都不红。
 *
 * 内联那一半在 jsdom 里杀得死——**浮层的 `max-height` 是一个内联样式，不是 class**，
 * 而"面板塌成 22px 时 class 全都在"那次教训要求的判据正是落在几何上。纯 CSS 那两条
 * jsdom 杀不掉（CSS Module 不生效、没有布局引擎），因此改由**读源码**钉住那两条声明
 * 还在——与 `vite-plugin-host.test.ts` 读宿主源码守跨包名字契约是同一个手法。
 */
function stubRect(node: Element, rect: { top: number; bottom: number }): void {
  node.getBoundingClientRect = () => rect as DOMRect;
}

/** 把编辑页塞进一个真的滚动容器里，容器与触发器的矩形都由调用方说了算。 */
function liftedEditor(input: { trigger: { top: number; bottom: number } }): {
  view: ReturnType<typeof render>;
  pane: HTMLDivElement;
} {
  const pane = document.createElement('div');
  pane.style.overflowY = 'auto';
  document.body.append(pane);
  stubRect(pane, { top: 0, bottom: 760 });
  const view = render(
    <AutomationEditor
      value={emptyAutomationDraft('UTC')}
      workspaces={[]}
      models={MODELS}
      skills={SKILLS}
      summons={SUMMONS}
      onChange={() => undefined}
      onSubmit={() => undefined}
      onConfigureModel={() => undefined}
      onManageSkills={() => undefined}
    />,
    { container: pane },
  );
  for (const hook of ['[data-automation-model]', '[data-automation-skills]']) {
    const node = pane.querySelector(hook);
    // 模型那一格的 ref 就挂在带钩子的这个 `<span>` 上；技能那一格挂在按钮的父层。
    stubRect(hook === '[data-automation-model]' ? node! : node!.parentElement!, input.trigger);
  }
  return { view, pane };
}

function floatSide(container: HTMLElement): string | null | undefined {
  return container
    .querySelector('[data-skill-menu]')
    ?.closest('[data-automation-float]')
    ?.getAttribute('data-automation-float');
}

describe('量出来的高度真的收进了面板', () => {
  /**
   * 技能 / 专家两个面板走的是 `<MenuFloat style={{ left, maxHeight }}>`。
   * 断言比的是**同一次量测**算出来的那个数，不是一个抄下来的字面量——后者会在
   * `menuFloatOf` 的算术改动时误红，而它守的根本不是那件事。
   */
  it('浮层锚点带着量出来的 maxHeight，不是只带 left', () => {
    const { pane } = liftedEditor({ trigger: { top: 40, bottom: 72 } });
    const anchor = pane.querySelector('[data-automation-skills]')!.parentElement!;
    fireEvent.click(pane.querySelector('[data-automation-skills]')!);
    const float = pane.querySelector('[data-automation-float]') as HTMLElement;

    expect(float.style.maxHeight).toBe(`${menuFloatOf(anchor).maxHeight}px`);
  });

  /**
   * **模型那一格此前只用了 `float.side`，量出来的高度被扔掉。**
   *
   * 后果不是"高一点矮一点"：1366×768 的笔记本上正文滚动区约 620px，按钮滚到中段时
   * 任一侧只剩约 290px，而面板自带 `min(360px, 50vh)`——被裁掉的正是底部那颗
   * 「配置自定义模型」，也就是这一格唯一的出口。
   */
  it('模型面板同样收进量出来的那个高度', () => {
    const { pane } = liftedEditor({ trigger: { top: 40, bottom: 72 } });
    const anchor = pane.querySelector('[data-automation-model]') as HTMLElement;
    fireEvent.pointerDown(pane.querySelector('[data-composer-model]')!);
    fireEvent.click(pane.querySelector('[data-composer-model]')!);
    /*
     * **模型面板 portal 到了 body，不在 `pane` 里面。** 浮层改走 `DocumentOverlay`
     * 之后这一查必然落空（返回 null，读 `.style` 当场炸）。查 `document` 不是放宽：
     * 面板仍必须存在、仍必须带着量出来的那个高度。
     */
    const panel = document.querySelector('[data-model-menu]') as HTMLElement;

    expect(panel.style.maxHeight).toBe(`${menuFloatOf(anchor).maxHeight}px`);
  });

  /**
   * **输入框工具条那两个调用点一个像素都不许变。** 不传 `maxHeight` 时面板上不该有
   * 内联高度——有的话，主界面那个菜单的尺寸就被这一轮悄悄改掉了。
   */
  it('不传高度的调用点上，面板一个内联 max-height 都没有', () => {
    const view = render(
      <ComposerModel
        models={MODELS}
        currentModelId="p1"
        onSelect={() => undefined}
        onConfigure={() => undefined}
      />,
    );
    fireEvent.click(view.container.querySelector('[data-composer-model]')!);

    expect(
      (view.baseElement.querySelector('[data-model-menu]') as HTMLElement).style.maxHeight,
    ).toBe('');
  });
});

/**
 * **纯 CSS 那两条：jsdom 杀不掉，改由读源码钉住。**
 *
 * 判据不是"洁癖"，两条各自都对应一次真实的坏法：
 *
 *  1. `.float > :first-child { max-height: inherit }` —— 没有它，锚点上算好的那个像素值
 *     传不进面板，面板照旧按自带的 420px 画，被滚动容器裁掉一截。伪类不是为了选得准，
 *     是为了**选得赢**：光写 `.float > *` 与面板自己那条 `max-height` 权重相同，
 *     谁生效取决于两份样式表注入的先后，而输了不会有任何现象。
 *  2. `.fromBelow` 里那句 `bottom: auto` —— `.panel` 上写着 `bottom: calc(100% + 8px)`，
 *     只加一句 `top` 的话两端同时被约束，面板会被拉伸成从触发器上方一直铺到下方。
 */
describe('两条 CSS 声明还在', () => {
  const cssOf = (file: string): string =>
    readFileSync(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src', file),
      'utf8',
    );

  it('浮层锚点把量好的高度传给里面那块面板', () => {
    expect(cssOf('surface/ui/automation-editor.module.css')).toMatch(
      /\.float\s*>\s*:first-child\s*\{[^}]*max-height:\s*inherit/u,
    );
  });

  it('向下开的那一档把 bottom 显式还原成 auto', () => {
    expect(
      readFileSync(
        path.resolve(
          path.dirname(fileURLToPath(import.meta.url)),
          '../../../../topos-ui/src/shared/ui/composer-menu.module.css',
        ),
        'utf8',
      ),
    ).toMatch(/\.fromBelow\s*\{[^}]*bottom:\s*auto/u);
  });
});

/**
 * 面板那一层的 class，用来比"这两次渲染的定位是不是同一种"。
 *
 * **查的是 `baseElement`（文档级）而不是挂载节点**：面板 portal 到了 body，查挂载节点
 * 会对三档一律返回空串——于是三个空串塞进 `Set` 只剩一个元素，用例红在
 * 「expected 1 to be 3」，而它想问的「三档定位是不是真不一样」根本没被问到。
 */
function panelClassOf(scope: HTMLElement): string {
  return scope.querySelector('[data-model-menu]')?.className ?? '';
}

function model(placement?: 'up-end' | 'up-start' | 'down-start') {
  const view = render(
    <ComposerModel
      models={MODELS}
      currentModelId="p1"
      {...(placement === undefined ? {} : { placement })}
      onSelect={() => undefined}
      onConfigure={() => undefined}
    />,
  );
  fireEvent.click(view.container.querySelector('[data-composer-model]')!);
  return panelClassOf(view.baseElement);
}

describe('ComposerModel 的位置参数', () => {
  it('不传参数时与输入框工具条今天那一档逐字相同', () => {
    const fallback = model();
    cleanup();
    expect(fallback).toBe(model('up-end'));
  });

  it('三档各不相同——参数真的改变了面板的定位', () => {
    const up = model('up-end');
    cleanup();
    const upStart = model('up-start');
    cleanup();
    const down = model('down-start');
    expect(new Set([up, upStart, down]).size).toBe(3);
  });
});

/* ------------------------------------------------------------------------- *
 * 收窄的是控件，不是那一整格
 * ------------------------------------------------------------------------- */

/**
 * **用户报的第二条：「宽限窗（秒）」那一格的说明折成了五行。**
 *
 * 根因是那个 `narrow`（`max-width: 120px`）挂在 `AutomationField` 上，而那一格里装着
 * 标题、控件、说明与反馈四样东西——120px 的上限于是把说明一起夹住了。真浏览器里量到的
 * 修复前后：1440×900 下那一格 120px 宽 / 说明五行，改完 760px 宽 / 一行。
 *
 * **jsdom 里量不出来**（CSS Module 不生效、没有布局引擎），因此这一条与上面那两条 CSS
 * 声明同一个手法：**读源码**。判据是"没有任何一个 `AutomationField` 带着 narrow"，
 * 把它挂回去当场红；而按"这一格在不在"那种断言，挂回去一条都不会红——那正是这个缺陷
 * 当初能活下来的原因。
 */
describe('宽度上限挂在控件上，不挂在整格上', () => {
  const srcOf = (file: string): string =>
    readFileSync(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src', file),
      'utf8',
    );

  /** 每一个 `<AutomationField …>` 开标签里的那一段属性文本。 */
  const fieldTags = (source: string): readonly string[] =>
    [...source.matchAll(/<AutomationField\b([^>]*)>/gu)].map((match) => match[1] ?? '');

  it.each(['surface/ui/AutomationEditor.tsx', 'surface/ui/AutomationSchedule.tsx'])(
    '%s 里没有任何一格把 narrow 挂在 AutomationField 上',
    (file) => {
      expect(fieldTags(srcOf(file)).filter((attrs) => attrs.includes('styles.narrow'))).toEqual([]);
    },
  );

  /** 反过来也要有：`narrow` 得真的还用在某个控件上，否则删光了这条也绿。 */
  it('narrow 仍然挂在控件上，而且不止一处', () => {
    const used = ['surface/ui/AutomationEditor.tsx', 'surface/ui/AutomationSchedule.tsx']
      .map((file) => srcOf(file).split('styles.narrow').length - 1)
      .reduce((sum, count) => sum + count, 0);
    expect(used).toBeGreaterThanOrEqual(2);
  });

  it('那条上限本身还在样式表里', () => {
    const css = readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../../src',
        'surface/ui/automation-editor.module.css',
      ),
      'utf8',
    );
    expect(css).toMatch(/\.narrow\s*\{[^}]*max-width:/u);
  });
});
