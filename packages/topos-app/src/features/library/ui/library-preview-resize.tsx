import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type RefObject,
} from 'react';

import styles from './app-library.module.css';

const PREVIEW_WIDTH_DEFAULT = 384;
const PREVIEW_WIDTH_MIN = 300;
const PREVIEW_WIDTH_MAX = 720;
const TABLE_WIDTH_MIN = 320;
const RESIZE_HANDLE_WIDTH = 8;
const RESIZE_KEY_STEP = 24;

export interface LibraryPreviewResize {
  readonly contentRef: RefObject<HTMLDivElement | null>;
  readonly style: CSSProperties;
  readonly handle: ReactElement;
}

export function useLibraryPreviewResize(): LibraryPreviewResize {
  const [width, setWidth] = useState(PREVIEW_WIDTH_DEFAULT);
  const contentRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<{ pointerId: number; x: number; width: number } | null>(null);
  const maximumWidth = (): number => {
    const available = contentRef.current?.clientWidth;
    return available === undefined || available === 0
      ? PREVIEW_WIDTH_MAX
      : Math.max(
          PREVIEW_WIDTH_MIN,
          Math.min(PREVIEW_WIDTH_MAX, available - TABLE_WIDTH_MIN - RESIZE_HANDLE_WIDTH),
        );
  };
  const resizeTo = (next: number): void => {
    setWidth(Math.max(PREVIEW_WIDTH_MIN, Math.min(maximumWidth(), next)));
  };
  useEffect(() => {
    const content = contentRef.current;
    if (content === null) {
      return;
    }
    const clampWidth = () => {
      if (content.clientWidth === 0) {
        return;
      }
      const maximum = Math.max(
        PREVIEW_WIDTH_MIN,
        Math.min(PREVIEW_WIDTH_MAX, content.clientWidth - TABLE_WIDTH_MIN - RESIZE_HANDLE_WIDTH),
      );
      setWidth((current) => Math.max(PREVIEW_WIDTH_MIN, Math.min(maximum, current)));
    };
    const observer = new ResizeObserver(clampWidth);
    observer.observe(content);
    clampWidth();
    return () => observer.disconnect();
  }, []);
  const handle = (
    <div
      className={styles.previewResizeHandle}
      role="separator"
      aria-label="调整文件预览宽度"
      aria-orientation="vertical"
      aria-valuemin={PREVIEW_WIDTH_MIN}
      aria-valuemax={PREVIEW_WIDTH_MAX}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(event) => {
        startRef.current = { pointerId: event.pointerId, x: event.clientX, width };
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={(event) => {
        const start = startRef.current;
        if (start !== null && start.pointerId === event.pointerId) {
          resizeTo(start.width + start.x - event.clientX);
        }
      }}
      onPointerUp={(event) => {
        if (startRef.current?.pointerId === event.pointerId) {
          startRef.current = null;
          event.currentTarget.releasePointerCapture?.(event.pointerId);
        }
      }}
      onPointerCancel={() => {
        startRef.current = null;
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          resizeTo(width + RESIZE_KEY_STEP);
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          resizeTo(width - RESIZE_KEY_STEP);
        } else if (event.key === 'Home') {
          event.preventDefault();
          resizeTo(PREVIEW_WIDTH_MIN);
        } else if (event.key === 'End') {
          event.preventDefault();
          resizeTo(maximumWidth());
        }
      }}
    />
  );
  return {
    contentRef,
    style: { '--library-preview-width': `${String(width)}px` } as CSSProperties,
    handle,
  };
}
