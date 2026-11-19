import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';

import { loadArtwork, illustrationClock, type ArtworkElement, type ArtworkKind } from './loader.js';
import { useIllustrationMotion } from './state.js';
import { connectArtwork } from './binding.js';

/** 画布上的数值跟随页面墨色，去掉承托背景后仍须可读。 */
function adaptCanvasText(element: ArtworkElement, root: HTMLElement | null): void {
  const context = element.shadowRoot?.querySelector('canvas')?.getContext('2d');
  if (context === null || context === undefined || root === null) {
    return;
  }
  const draw = context.fillText.bind(context);
  context.fillText = (text, x, y, maxWidth) => {
    context.save();
    context.fillStyle = `hsl(${getComputedStyle(root).getPropertyValue('--foreground')})`;
    if (maxWidth === undefined) {
      draw(text, x, y);
    } else {
      draw(text, x, y, maxWidth);
    }
    context.restore();
  };
}

/** 插件 CSP 不允许内联样式节点；通过组件自己的样式表保留原始绘制布局。 */
function adoptArtworkStyles(element: ArtworkElement): void {
  const root = element.shadowRoot;
  if (root === null) {
    return;
  }
  const styles = [...root.querySelectorAll('style')];
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(
    `${styles.map((style) => style.textContent).join('\n')}\n.hit,.field{visibility:hidden!important}`,
  );
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
  for (const style of styles) {
    style.remove();
  }
}

export function Artwork(props: { readonly kind: ArtworkKind }) {
  const reduced = useIllustrationMotion();
  const container = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const mount = container.current;
    if (mount === null) {
      return undefined;
    }
    let live = true;
    let detach: (() => void) | undefined;
    void loadArtwork(props.kind)
      .then(() => {
        if (!live) {
          return;
        }
        const element = document.createElement(`hose-${props.kind}`) as ArtworkElement;
        element.inert = true;
        element.setAttribute('aria-hidden', 'true');
        // 角色只负责绘制；业务事件、表单与焦点始终属于原控件。
        const root =
          props.kind === 'button' ? mount.closest<HTMLElement>('button,a') : mount.parentElement;
        if (props.kind === 'slider') {
          const slider = root?.querySelector('[role="slider"]');
          element.setAttribute('min', slider?.getAttribute('aria-valuemin') ?? '0');
          element.setAttribute('max', slider?.getAttribute('aria-valuemax') ?? '100');
          element.setAttribute('step', '0.01');
        }
        mount.append(element);
        adoptArtworkStyles(element);
        // 尺寸必须在绘制层可见后读取；减少动态效果会立即停止上游尺寸监听。
        mount.dataset['ready'] = 'true';
        element.fit?.();
        if (props.kind === 'slider' || props.kind === 'progress') {
          adaptCanvasText(element, root ?? null);
        }
        detach = connectArtwork(element, root, props.kind);
        if (illustrationClock()?.calm === true) {
          element.disconnectedCallback?.();
        }
      })
      .catch(() => {
        // 资源不可用时保留原控件；不能让外观资源阻断操作。
        mount.dataset['ready'] = 'false';
      });
    return () => {
      live = false;
      detach?.();
      mount.replaceChildren();
      delete mount.dataset['ready'];
    };
  }, [props.kind, reduced]);
  return (
    <span
      ref={container}
      className={`illustrated-art illustrated-art-${props.kind}`}
      aria-hidden="true"
    />
  );
}

export function ControlFrame(props: {
  readonly kind: ArtworkKind;
  readonly enabled: boolean;
  readonly children: ReactNode;
}) {
  const root = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    root.current?.dispatchEvent(new Event('illustrated:sync'));
  });
  return (
    <span
      ref={root}
      data-enabled={props.enabled}
      className={`illustrated-control${props.enabled ? ` illustrated-control-${props.kind}` : ''}`}
    >
      {props.enabled ? <Artwork kind={props.kind} /> : null}
      {props.children}
    </span>
  );
}
