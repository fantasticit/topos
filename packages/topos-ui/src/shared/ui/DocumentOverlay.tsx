import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { registerDismissBranch } from '../lib/use-dismiss.js';
import { useOverlayPresence } from './use-overlay-presence.js';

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
   * **这里试过换成 `useLayoutEffect`，失败了，记下来免得再试。**
   *
   * 动机是想把「容器还没建好」那一帧也抹掉（`useEffect` 在浏览器绘制之后才跑）。
   * 结果是跨文档那一档整个不工作——原生子文档那条路的容器要 `await environment.mount()`
   * 才拿得到，把宿主副作用提前到提交阶段之后，`document-overlay.test.tsx` 里那三条
   * 跨 iframe 的用例全红（浮层再也没落进子文档）。
   *
   * 所以保留 `useEffect`：浮层比从前晚一帧出现，但**出现时已经在对的位置**。
   * 那一帧的代价远小于它要治的病（见下面 render 那段注释）。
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
        zIndex: 'var(--z-overlay)',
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
