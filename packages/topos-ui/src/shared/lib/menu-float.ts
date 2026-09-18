import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/**
 * **一个浮层该往哪一侧开、能占多高、横向从哪里起。**
 *
 * 这三件事都属于**调用方的知识**：同一个选择器摆在屏幕底部的工具条上和摆在一张表单
 * 中段，答案完全相反。把它们写死在选择器组件里，第二个调用点就必然错——定时任务编辑页
 * 上那三个菜单正是这么飞出面板的。
 *
 * ## 为什么要问"最近的滚动祖先"，而不是只看视口
 *
 * 绝对定位的浮层会被任何一个 `overflow` 不为 `visible` 的祖先裁掉，而本仓的正文区
 * （`app-shell.module.css` 的 `.body`）恰好就是这么一个滚动容器。只按视口算的话，
 * 一个"落在视口内"的面板照样可以有一半在滚动容器外面——那一半在屏幕上根本不存在，
 * 而没有任何一处会报错。
 */
export interface MenuFloat {
  /** 面板落在触发器的下方还是上方。**取剩余空间大的那一侧。** */
  readonly side: 'below' | 'above';
  /** 横向起点，相对定位上下文（`offsetParent`）。**贴着自己的触发器**，不是贴着整行。 */
  readonly left: number;
  /** 这一侧真正剩下的高度。面板据此收窄，否则它会被滚动容器裁掉一截。 */
  readonly maxHeight: number;
}

/** 浮层与触发器之间的间距，以及与裁剪框边缘留出的余量。 */
const GAP = 8;
const EDGE = 8;

/** 面板再挤也要留得下搜索框加两三行，比这更矮不如不摆。 */
const FLOOR = 160;

/**
 * 谁会裁掉这个元素。
 *
 * 往上找第一个 `overflow` 不为 `visible` 的祖先；一个都没有就是视口本身。
 * **只找第一个**：更外层的裁剪框只会更大，而更大的那个不影响"这一侧还剩多少"。
 */
const CLIPPING = new Set(['auto', 'scroll', 'hidden', 'clip', 'overlay']);

/**
 * 这一档 `overflow` 会不会裁掉子元素。
 *
 * **正着列，不写成"不等于 `visible`"**：读不出来的时候（没有布局引擎的环境里
 * `getComputedStyle` 会给空串）后者会把每一个祖先都当成裁剪框，于是"剩多少空间"
 * 全部算成负数——那不是保守，是把答案换成了另一个错的答案。
 */
function clipBoxOf(el: HTMLElement): { top: number; bottom: number } {
  /*
   * 这里此前有一条给"原生浮层文档"的捷径：那一档里菜单住在一个独立子文档里，裁剪框
   * 不是任何一个祖先，而是整块子视图在主窗口里的位置（按 `data-native-glass-y` 补偿）。
   * 系统材质那一整套已经撤掉，子文档不再存在，那条分支永远走不到，一并删掉。
   */
  for (let node = el.parentElement; node !== null; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (CLIPPING.has(style.overflowX) || CLIPPING.has(style.overflowY)) {
      const rect = node.getBoundingClientRect();
      return { top: Math.max(rect.top, 0), bottom: Math.min(rect.bottom, window.innerHeight) };
    }
  }
  return { top: 0, bottom: window.innerHeight };
}

/** 量一次。**纯函数式的读**：只读几何，不碰 DOM。 */
export function menuFloatOf(trigger: HTMLElement): MenuFloat {
  const rect = trigger.getBoundingClientRect();
  const box = clipBoxOf(trigger);
  const below = box.bottom - rect.bottom - GAP - EDGE;
  const above = rect.top - box.top - GAP - EDGE;
  const side = below >= above ? 'below' : 'above';
  return {
    side,
    left: trigger.offsetLeft,
    maxHeight: Math.max(FLOOR, Math.round(side === 'below' ? below : above)),
  };
}

/** 向上开的浮层最多占这么高；再高读起来也不是一张"列表"了。 */
export const CEILING_CAP = 360;

/**
 * **底边钉死、向上生长的浮层能占多高。**
 *
 * 输入框上方那两张面板（`/` 与 `@`）不是按触发器定位的：它们贴着输入区的上沿
 * （`bottom: calc(100% + 8px)`），而高度此前写死成 `min(360px, 50vh)`——那个式子里
 * **没有一项与"上面到底还剩多少"有关**。窗口一矮（或输入区本来就靠上），面板就从
 * 应用的上边缘顶出去：越界的那一截在屏幕上根本不存在，而列表恰恰是从上往下读的，
 * 被切掉的正是第一批候选项。
 *
 * **量不出来时返回 `undefined`，不返回一个兜底数字。** 没有布局引擎的环境里几何全是
 * 0，硬折算出来的高度会是负数或一个凭空的常数；那时交给样式表里的静态兜底，比写一个
 * 假数字诚实。
 *
 * **也不设下限。** 设了下限就等于承认"空间不够时照样溢出"，而这条修的就是溢出本身；
 * 空间真的只剩一点点时，一张矮面板仍然能翻，一张越界的面板则连第一行都读不到。
 */
export function ceilingAwareHeightOf(bottom: number, clipTop: number): number | undefined {
  const room = Math.round(bottom - clipTop - GAP - EDGE);
  if (!Number.isFinite(room) || room <= 0) {
    return undefined;
  }
  return Math.min(CEILING_CAP, room);
}

/**
 * 把上面那条量在一个真实元素上：**面板自己的底边**减去裁剪框的上沿。
 *
 * 用面板而不是触发器，因为这两张面板的底边由 `bottom` 定死，与它自己的高度无关——
 * 量它得到的就是"从我脚下到天花板还剩多少"。窗口尺寸变了要重量：那是这段空间唯一
 * 会变的时候（打开期间用户滚动不改变面板与输入区的相对位置）。
 */
export function useCeilingAwareHeight<T extends HTMLElement>(): {
  readonly ref: RefObject<T | null>;
  readonly maxHeight: number | undefined;
} {
  const ref = useRef<T>(null);
  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const node = ref.current;
    if (node === null) {
      return;
    }
    const measure = (): void => {
      const rect = node.getBoundingClientRect();
      setMaxHeight(ceilingAwareHeightOf(rect.bottom, clipBoxOf(node).top));
    };
    measure();
    window.addEventListener('resize', measure);
    /*
     * **输入区自己长高时也要重量。**
     *
     * 面板的底边钉在输入区容器上（`bottom: calc(100% + 8px)`），那个容器一长高，面板
     * 底边跟着上移、头顶剩下的空间随之变小——而 `resize` 只在**窗口**尺寸变化时发，
     * 这条路一次都不会触发。会在面板开着的时候把输入区撑高的东西不止一样：附件行、
     * 那条附件被拒的提示、以及用户把草稿写成多行。
     *
     * 没有 `ResizeObserver` 的环境（jsdom）跳过：那里几何本来就恒为 0，量了也没有意义。
     */
    const parent = node.offsetParent;
    const observer =
      typeof ResizeObserver === 'undefined' || !(parent instanceof HTMLElement)
        ? undefined
        : new ResizeObserver(measure);
    if (observer !== undefined && parent instanceof HTMLElement) {
      observer.observe(parent);
    }
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, []);
  return { ref, maxHeight };
}

export interface MenuFloatHandle {
  /** 挂在触发器上。**它的 `offsetParent` 必须是那个浮层锚点**，横向起点由此得来。 */
  readonly ref: (node: HTMLElement | null) => void;
  /** 量到的结果。**没量过是 `null`**——那时候面板还不该画出来。 */
  readonly float: MenuFloat | null;
  /**
   * 现在量一次。
   *
   * **在"打开"那一下之前调用**（`pointerdown` 早于 `click`），这样面板第一帧就落在
   * 对的位置上，而不是先画错再跳一下。打开之后用户滚动页面不会重量：那时面板跟着
   * 表单一起动，与触发器的相对位置本来就没变。
   */
  readonly measure: () => void;
}

export function useMenuFloat(): MenuFloatHandle {
  const node = useRef<HTMLElement | null>(null);
  const [float, setFloat] = useState<MenuFloat | null>(null);
  const ref = useCallback((next: HTMLElement | null) => {
    node.current = next;
  }, []);
  const measure = useCallback(() => {
    const current = node.current;
    if (current !== null) {
      setFloat(menuFloatOf(current));
    }
  }, []);
  return { ref, float, measure };
}
