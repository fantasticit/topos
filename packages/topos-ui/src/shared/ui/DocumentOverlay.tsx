import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { registerDismissBranch } from '../lib/use-dismiss.js';
import { useOverlayPresence } from './use-overlay-presence.js';

/**
 * 浮层该画在第几层。
 *
 * ## 为什么不能是一个常数
 *
 * 这个浮层 portal 到 `document.body`，于是它在层叠里的对手**不是页面内容，而是别的
 * portal**——antd 的对话框、抽屉、以及它自己的下拉。此前这里写死 `var(--z-overlay)`
 * （20），那是**页面内**那一档的值；只要锚点被摆进一个 antd 弹窗（实测 `.ant-modal-wrap`
 * 在 1000，而 antd 自己的下拉在弹窗里会抬到 1250），这个浮层就整个画在弹窗底下。
 *
 * 屏幕上的现象是「点了模型没反应」——面板其实挂上了，实测 280×156、坐标也对，就是被
 * 盖住。定时任务的编辑页从整屏改成浮窗的那一刻，这一条才第一次暴露出来。
 *
 * ## 判据：比锚点所在的那一层高一档
 *
 * 从锚点往上把整条链上的数值 `z-index` 都看一遍，取**最大的那个**再加一。
 * 这样对话框（1000 → 1001）、抽屉、命令面板、以及将来任何一种容器都自动成立，
 * 不必在这里维护一张跟着 antd 版本漂移的常数表。
 *
 * **为什么是最大值而不是第一个命中的。** 第一版写的是「第一个」，今天也对——因为从
 * 定时任务那个锚点到 `.ant-modal-wrap` 之间恰好一条数值层级都没有。但那是**运气，
 * 不是判据**：任何人给弹窗内任意一层包裹元素加一条 `z-index: 1`，遍历就会停在那儿、
 * 算出 2、再被下限抬到 20，于是「点了模型没反应」原样回来，而用例全绿。多走完一条链
 * 的代价是几十次 `getComputedStyle`（只在浮层挂载那一下），换掉的是一个随时会被
 * 无意推翻的不变量。
 *
 * 下限仍是页面那一档：锚点在普通页面里时（一路上没有任何数值层级）结果与从前逐字相同。
 * 它不是防御性写法而是**承重的**——输入坞自己带 `z-index: var(--z-raised)`（10），
 * 少了这条下限，坞里的菜单会算成 11，掉到 `.previewColumn`（20）与 `.responsiveSider`
 * （21）底下：760px 以下开着预览时，那些菜单直接被盖住。
 */
function layerOf(anchor: HTMLElement, floor: number): number {
  let highest = floor;
  for (let node: HTMLElement | null = anchor; node !== null; node = node.parentElement) {
    const found = Number.parseInt(getComputedStyle(node).zIndex, 10);
    if (Number.isFinite(found)) {
      highest = Math.max(highest, found + 1);
    }
  }
  return highest;
}

/** 页面内那一档（`--z-overlay`）。读不出来时退回它的字面值，不让浮层掉到 0。 */
function pageLayer(anchor: HTMLElement): number {
  const raw = getComputedStyle(anchor.ownerDocument.documentElement).getPropertyValue(
    '--z-overlay',
  );
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) ? parsed : 20;
}

/*
 * 浮层一律挂到文档顶层。
 *
 * **这里此前还有第二条路**：`NativeOverlayContext` 提供一个"原生浮层环境"，跨文档的
 * 菜单（输入框被搬进一个独立的 `NSVisualEffectView` 子视图时）经它挂进那个子文档，
 * 位置再按 `data-native-glass-x/y` 补偿一次偏移。那条路服务的是**系统材质**那一整套，
 * 而它已经连同界面里的液态玻璃一起撤掉了：`NativeGlassSurface` 没了，就再没有任何
 * 地方提供这个 context，也再没有任何地方把 `data-native-glass` 写成 `on`。
 *
 * 撤掉而不是留着：一条永远走不到的分支比没有更糟——它会让下一个人以为跨文档那一档
 * 还在工作，而实际上它连一个提供方都没有。
 */
export function DocumentOverlay(props: {
  readonly anchor: RefObject<HTMLElement | null>;
  readonly children: ReactNode;
  readonly open?: boolean;
}) {
  const open = props.open ?? true;
  const presence = useOverlayPresence(open);
  const lastChildren = useRef(props.children);
  if (open) {
    lastChildren.current = props.children;
  }
  const [container, setContainer] = useState<HTMLDivElement>();
  /*
   * **用 `useEffect` 而不是 `useLayoutEffect`。**
   *
   * 当初试过换成后者，动机是想把「容器还没建好」那一帧也抹掉（`useEffect` 在浏览器
   * 绘制之后才跑）。那次失败的具体理由**已经不成立了**：它挂在跨文档那条路上——
   * 子文档的容器要 `await` 才拿得到，提交阶段拿不到——而那条路连同原生浮层一起撤了。
   *
   * 现在保留 `useEffect` 的理由只剩一条，但它自己就够：`setContainer` 会触发第二次
   * 渲染，放在 `useLayoutEffect` 里就是**同步的连续两次布局**，而这个组件挂在每一次
   * 菜单打开上。换过去之前请先量，别只凭「少一帧」就动。
   *
   * 那一帧本身不刺眼：容器没建好时内容以 `hidden` 进 DOM（见下面 render 那段注释），
   * 查得到、点得着，只是不画出来。
   */
  useEffect(() => {
    const anchor = props.anchor.current;
    if (anchor === null || !presence.present) {
      return;
    }
    const source = anchor.ownerDocument.documentElement;
    /* 锚点不在主文档里就什么都不挂：那一档过去由原生浮层环境接管，而它已经撤了。 */
    if (anchor.ownerDocument !== document) {
      return;
    }
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    const install = (handle: { container: HTMLDivElement; update(): void; dispose(): void }) => {
      if (cancelled) {
        handle.dispose();
        return;
      }
      const host = handle.container;
      host.dataset.documentOverlay = 'true';
      Object.assign(host.style, {
        position: 'fixed',
        pointerEvents: 'none',
        zIndex: String(layerOf(anchor, pageLayer(anchor))),
      });
      const update = () => {
        const rect = anchor.getBoundingClientRect();
        Object.assign(host.style, {
          left: `${String(rect.left)}px`,
          top: `${String(rect.top)}px`,
          width: `${String(rect.width)}px`,
          height: `${String(rect.height)}px`,
        });
        handle.update();
      };
      update();
      const unregister = registerDismissBranch(anchor, host);
      const resize = new ResizeObserver(update);
      resize.observe(anchor);
      anchor.ownerDocument.addEventListener('scroll', update, true);
      anchor.ownerDocument.defaultView?.addEventListener('resize', update);
      const origin = new MutationObserver(update);
      origin.observe(source, { attributes: true });
      setContainer(host);
      cleanup = () => {
        resize.disconnect();
        anchor.ownerDocument.removeEventListener('scroll', update, true);
        anchor.ownerDocument.defaultView?.removeEventListener('resize', update);
        origin.disconnect();
        unregister();
        handle.dispose();
      };
    };
    const host = document.createElement('div');
    document.body.append(host);
    install({ container: host, update: () => undefined, dispose: () => host.remove() });
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [props.anchor, presence.present]);
  if (!presence.present) {
    return null;
  }
  /*
   * **容器没建好的那一帧：内容进 DOM，但不画出来。**
   *
   * 这里原先是 `container === undefined ? props.children : createPortal(...)`——
   * 第一帧把浮层**画在它在 DOM 里的原位**（跟着触发器所在的那个流排版，没有任何定位），
   * 副作用跑完拿到定位容器之后才 portal 过去。屏幕上就是用户报的那一下：
   * **弹窗先出现在一个地方，再挪到该在的位置**，tooltip 也不例外。
   *
   * 试过直接 `return null`，不行：容器是在副作用里建的，而一大批用例（斜杠清单、
   * `@` 菜单、成员点名……）在触发之后**同步**查 DOM，`null` 让它们查不到任何东西。
   * 那不是用例写松了——「输入 `/` 之后清单就在那儿」本来就是这个产品的事实。
   *
   * 所以两头都要：`hidden` 让这一帧不占版面、不被画出来（`display: none`），
   * 而节点仍在文档里，查得到、点得着。副作用跑完就 portal 到定位好的容器，
   * 进场动画从正确的位置起算。
   */
  if (container === undefined) {
    return <div hidden>{props.children}</div>;
  }
  return createPortal(
    <div
      data-overlay-motion="true"
      data-closing={String(!open)}
      aria-hidden={!open}
      inert={!open}
      onAnimationEnd={(event) => {
        if ((event.target as Element).parentElement === event.currentTarget) {
          presence.completeExit();
        }
      }}
      style={{ display: 'contents', pointerEvents: open ? 'auto' : 'none' }}
    >
      {open ? props.children : lastChildren.current}
    </div>,
    container,
  );
}
