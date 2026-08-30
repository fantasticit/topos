import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import type { UiServicesFactory } from '@topos/ui-extension';
import { PluginMountPoint, useUiContributions } from './ui-extensions.js';
import styles from './app-transcript.module.css';

const MIN = 320;
const MAX = 720;
const INITIAL = 384;
const STEP = 24;

/** 侧栏的布局、尺寸和焦点属于宿主，内容、可用性与行为属于贡献。 */
export function PluginTranscriptLayout(props: {
  children: ReactNode;
  input: {
    workspaceId?: string | undefined;
    sessionId?: string | undefined;
    today?: number | undefined;
  };
  services?: UiServicesFactory | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
}) {
  const panels = useUiContributions(
    'transcript.aside',
    props.input.sessionId === undefined ? 'session-maybe' : 'session',
  ).filter((item) => item.region === 'sidepanel');
  const [selected, setSelected] = useState<string>();
  const [available, setAvailable] = useState<ReadonlySet<string>>(() => new Set());
  const [width, setWidth] = useState(INITIAL);
  const layout = useRef<HTMLElement>(null);
  const resize = useRef<{ pointerId: number; x: number; width: number } | undefined>(undefined);
  const active = panels.find((item) => item.id === selected);
  const isOpen = active !== undefined;
  const maximum = useCallback(() => {
    const size = layout.current?.clientWidth ?? 0;
    return size === 0 ? MAX : Math.max(MIN, Math.min(MAX, size - MIN - 8));
  }, []);
  const changeWidth = (next: number): void => setWidth(Math.max(MIN, Math.min(maximum(), next)));
  const onOpenChange = props.onOpenChange;
  useEffect(() => {
    onOpenChange?.(isOpen);
    return () => onOpenChange?.(false);
  }, [isOpen, onOpenChange]);
  useEffect(() => {
    if (!isOpen || layout.current === null) {
      return;
    }
    const clamp = (): void => setWidth((current) => Math.max(MIN, Math.min(maximum(), current)));
    const observer = new ResizeObserver(clamp);
    observer.observe(layout.current);
    clamp();
    return () => observer.disconnect();
  }, [isOpen, maximum]);
  const close = (id: string): void => {
    setSelected(undefined);
    requestAnimationFrame(() => {
      const container = [
        ...(layout.current?.querySelectorAll<HTMLElement>('[data-plugin-panel]') ?? []),
      ].find((item) => item.dataset.pluginPanel === id);
      container?.querySelector<HTMLElement>('button,[tabindex="0"]')?.focus();
    });
  };
  return (
    <section
      ref={layout}
      data-view="transcript"
      className={styles.transcriptLayout}
      data-plugin-panel-open={String(isOpen)}
      data-plugin-panel-available={String(!isOpen && panels.some((item) => available.has(item.id)))}
      style={{ '--plugin-panel-width': `${width}px` } as CSSProperties}
    >
      {props.children}
      {!isOpen ? null : (
        <div
          className={styles.pluginPanelResizeHandle}
          role="separator"
          aria-label="调整侧栏宽度"
          aria-orientation="vertical"
          aria-valuemin={MIN}
          aria-valuemax={MAX}
          aria-valuenow={width}
          tabIndex={0}
          onPointerDown={(event) => {
            resize.current = { pointerId: event.pointerId, x: event.clientX, width };
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }}
          onPointerMove={(event) => {
            const start = resize.current;
            if (start?.pointerId === event.pointerId) {
              changeWidth(start.width + start.x - event.clientX);
            }
          }}
          onPointerUp={(event) => {
            resize.current = undefined;
            event.currentTarget.releasePointerCapture?.(event.pointerId);
          }}
          onPointerCancel={() => {
            resize.current = undefined;
          }}
          onKeyDown={(event) => {
            const next = {
              ArrowLeft: width + STEP,
              ArrowRight: width - STEP,
              Home: MIN,
              End: maximum(),
            }[event.key];
            if (next !== undefined) {
              event.preventDefault();
              changeWidth(next);
            }
          }}
        />
      )}
      {panels.map((item) => (
        <div
          key={item.id}
          data-plugin-panel={item.id}
          className={active?.id === item.id ? styles.pluginPanelPane : undefined}
          hidden={isOpen && active?.id !== item.id}
        >
          <PluginMountPoint
            contribution={{
              ...item,
              mount: active?.id === item.id ? item.mount : (item.launcher ?? item.mount),
            }}
            services={props.services}
            input={{
              ...props.input,
              panel: {
                isOpen: active?.id === item.id,
                open: () => setSelected(item.id),
                close: () => close(item.id),
                setAvailable: (value: boolean) =>
                  setAvailable((current) => {
                    if (current.has(item.id) === value) {
                      return current;
                    }
                    const next = new Set(current);
                    if (value) {
                      next.add(item.id);
                    } else {
                      next.delete(item.id);
                    }
                    return next;
                  }),
              },
            }}
          />
        </div>
      ))}
    </section>
  );
}

export function PluginActivityOutlet(props: {
  input: unknown;
  services?: UiServicesFactory | undefined;
}) {
  return useUiContributions('transcript.aside', 'session')
    .filter((item) => (item.region ?? 'activity') === 'activity')
    .map((item) => (
      <PluginMountPoint
        key={item.id}
        contribution={item}
        input={props.input}
        services={props.services}
      />
    ));
}
