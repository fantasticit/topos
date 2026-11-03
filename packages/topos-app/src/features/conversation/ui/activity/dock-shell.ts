/**
 * 活动面板**两种形态共用的那一层壳**：折叠断点与"点一下滚到转录那一行"。
 *
 * 从 `ActiveDock.tsx` 里搬出来：活动面板与转录卡定位（`conversation.reveal`）共用同一个断点、
 * 同一套 `data-dock-target` 锚点、同一条三档降级链。
 *
 * **搬运是逐字的**：这份文件里的实现与它在 `ActiveDock.tsx` 里的原样一字不差，
 * 连注释一起。通用形态那条路因此"一个字不改"。
 */
import { useEffect, useState } from 'react';

import styles from '@/features/conversation/ui/activity/active-dock.module.css';
import { scrollToRevealOffset } from './reveal-offset-navigation.js';

/**
 * 窄于这个视口宽度就折叠成徽章。**看视口不看容器**（design.md「已知口子」）：
 * 侧栏展开/收起会改可用宽度，而这个断点只看 `window.innerWidth`，极窄侧栏 +
 * 中等视口时可能早折叠一档——保守方向可接受（宁可折叠不可遮挡对话区）。
 */
export const NARROW_BREAKPOINT_PX = 1200;

/**
 * 找到转录里那一行自己的锚点节点。**不拼 CSS 选择器字符串**——`rowId` 若带双引号
 * （协议里它是不透明字符串，不保证不含），`[data-dock-target="${rowId}"]` 这种插值
 * 会拼出语法错误的选择器，`querySelector` 当场抛 `SyntaxError`。改成取回全部锚点
 * 再按属性值精确比对，绕开转义这整个问题。
 */
function findRowAnchor(rowId: string): Element | null {
  const candidates = document.querySelectorAll('[data-dock-target]');
  for (const candidate of candidates) {
    if (candidate.getAttribute('data-dock-target') === rowId) {
      return candidate;
    }
  }
  return null;
}

/**
 * 行级锚点找不到时的**卡级**兜底。插件条目卡折叠时内部每一条的 `data-dock-target` 跟着
 * 卸载（`ProcessShell.tsx` 的 `{open ? content : null}`），但卡片自己的节点不卸载，
 * `PresentationCard` 在它的外层节点上留了一份 `data-dock-card-targets`（这张卡装着哪些
 * 条目锚点，JSON 数组；锚点由平台按 (owner, key) 生成，可能含逗号，故不用分隔串）。
 * 带活动摘要的整张卡把锚点挂在卡片自己的节点上；实时卡实例的一组把它装着的那几张卡的锚点
 * 挂在组的外层节点上（iframe 里那一张的位置平台看不见）。
 */
function targetsOf(card: Element): readonly string[] {
  try {
    const parsed: unknown = JSON.parse(card.getAttribute('data-dock-card-targets') ?? '[]');
    return Array.isArray(parsed)
      ? parsed.filter((one): one is string => typeof one === 'string')
      : [];
  } catch {
    return [];
  }
}

function findTaskCardAnchor(rowId: string): Element | null {
  const cards = document.querySelectorAll('[data-dock-card-targets]');
  for (const card of cards) {
    if (targetsOf(card).includes(rowId)) {
      return card;
    }
  }
  return null;
}

/** 卡片折叠着就点一下它自己的折叠头——和用户手动点开是同一个入口。 */
function expandTaskCardIfCollapsed(card: Element): void {
  if (card.getAttribute('data-process-open') === 'true') {
    return;
  }
  const toggle = card.querySelector('[data-process-toggle]');
  if (toggle instanceof HTMLElement) {
    toggle.click();
  }
}

function highlightElement(target: Element): void {
  /*
   * `styles.highlight` 在 `noUncheckedIndexedAccess` 下是 `string | undefined`。
   * `classList.add('')` 在浏览器与 jsdom 里都会抛 `DOMTokenList` 异常——本意是防
   * `undefined`，`?? ''` 那种写法反而换成了另一个必抛的空字符串，所以这里判空
   * 后直接跳过，不给一个必然出错的兜底值。**类不移除**——已知口子（design.md）：
   * 连点两次同一行，第二次动画不会重播，因为类还在。
   */
  const highlightClass = styles.highlight;
  if (highlightClass !== undefined) {
    target.classList.add(highlightClass);
  }
}

/** 放得下就居中；比视口高时对齐顶部，居中会把开头滚到视口上方。 */
function revealBlockOf(target: Element): ScrollLogicalPosition {
  const room = target.closest('[data-scroll-pane]')?.clientHeight ?? window.innerHeight;
  return target.getBoundingClientRect().height > room ? 'start' : 'center';
}

export type DockNavigationOutcome = 'row' | 'card' | 'missing';

/**
 * 三档降级链（design.md 已知口子；review finding 1）。此前"目标不在 DOM 里就什么
 * 都不做"的免责理由是"那一行刚被转录移除，下次渲染面板里也没它了"——这句话有两条
 * 反例：折叠会卸载行级锚点（那一行没有移除，只是暂时看不见）；转录只渲染最后 400
 * 行（`AppTranscript.tsx` 的 `TRANSCRIPT_WINDOW`）而面板吃的是未截窗的全量，早期
 * 未完成的项会被挤出渲染窗口。两条都不该静默失败。
 *
 *  1. 行级锚点——多数情况下就是它，直接滚过去。
 *  2. 找不到就退到所属的任务清单卡（只有 `task` 有这一档）：折叠着就先展开，
 *     再滚过去。
 *  3. 两档都没找到——这一行既不在转录窗口里，也没有一张收着它的卡。调用方据此
 *     摆一条看得见的反馈。
 */
export function navigateToDockTarget(rowId: string): DockNavigationOutcome {
  const row = findRowAnchor(rowId);
  if (row !== null) {
    row.scrollIntoView({ block: revealBlockOf(row) });
    highlightElement(row);
    return 'row';
  }
  const card = findTaskCardAnchor(rowId);
  if (card !== null) {
    expandTaskCardIfCollapsed(card);
    if (!scrollToRevealOffset(card, rowId)) {
      card.scrollIntoView({ block: revealBlockOf(card) });
    }
    highlightElement(card);
    return 'card';
  }
  return 'missing';
}

function isNarrowViewport(breakpointPx: number): boolean {
  return window.innerWidth < breakpointPx;
}

/**
 * 折叠断点跟着窗口宽度走。**用 `resize` 而不是 `matchMedia`**：这个包的测试环境
 * 里 `matchMedia` 是一个恒为 `matches: false` 的桩（`test/setup.ts`），用它就测不出
 * 折叠这条行为；`resize` 事件真实存在、也真实可控。
 */
export function useIsNarrowViewport(breakpointPx: number): boolean {
  const [narrow, setNarrow] = useState(() => isNarrowViewport(breakpointPx));
  useEffect(() => {
    const onResize = () => setNarrow(isNarrowViewport(breakpointPx));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [breakpointPx]);
  return narrow;
}
