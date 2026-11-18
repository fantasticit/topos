import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';

import { loadArtwork, illustrationClock, type ArtworkElement, type ArtworkKind } from './loader.js';
import { useIllustrationMotion } from './state.js';
import { connectArtwork } from './binding.js';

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
        const style = document.createElement('style');
        style.textContent = '.hit,.field{visibility:hidden!important}';
        element.shadowRoot?.append(style);
        detach = connectArtwork(element, root, props.kind);
        mount.dataset['ready'] = 'true';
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
