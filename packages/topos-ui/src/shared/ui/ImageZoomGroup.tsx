import { createContext, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';

import { ImageLightbox, type ImageLightboxItem } from './ImageLightbox.js';

/**
 * **正文图片点开放大**的那一组（U06）。
 *
 * 提供方圈出一组（例如一轮回复）：组内 markdown 图片变成可聚焦的按钮，点击 / `Enter`
 * 打开那一份统一的 {@link ImageLightbox}，组里的多张图在放大层里左右切换；关闭后焦点回到
 * 打开它的那张图。没有提供方的地方（文件预览、设置页里的说明文字）图片照旧只是图片。
 *
 * 组的边界是 DOM 上带 `data-image-zoom-group` 的那个祖先：打开那一刻按文档顺序取组内
 * 还可点的图，所以流式中途长出来的图、加载失败退出的图都按此刻的样子算。
 */
export interface ImageZoomPort {
  readonly open: (image: HTMLImageElement) => void;
}

export const ImageZoomContext = createContext<ImageZoomPort | undefined>(undefined);

/** 组内可放大的图都带这个抓手；失败的图不带。 */
export const ZOOMABLE_IMAGE_SELECTOR = 'img[data-image-zoomable]';

interface ZoomState {
  readonly items: readonly ImageLightboxItem[];
  readonly index: number;
  readonly open: boolean;
}

function groupImages(image: HTMLImageElement): readonly HTMLImageElement[] {
  const group = image.closest('[data-image-zoom-group]');
  if (group === null) {
    return [image];
  }
  return [...group.querySelectorAll<HTMLImageElement>(ZOOMABLE_IMAGE_SELECTOR)];
}

export function ImageZoomGroup(props: { readonly children: ReactNode }) {
  const [state, setState] = useState<ZoomState | undefined>(undefined);
  const trigger = useRef<HTMLImageElement | null>(null);
  const open = useCallback((image: HTMLImageElement) => {
    const images = groupImages(image);
    trigger.current = image;
    setState({
      items: images.map((node, index) => ({
        id: `${String(index)}:${node.currentSrc || node.src}`,
        name: node.alt || '图片',
        src: node.currentSrc || node.src,
      })),
      index: Math.max(0, images.indexOf(image)),
      open: true,
    });
  }, []);
  const close = useCallback(() => {
    setState((current) => (current === undefined ? current : { ...current, open: false }));
    // 焦点回到打开它的那张图，不是放大层里最后看的那一张：用户从哪里进来就回到哪里。
    trigger.current?.focus();
  }, []);
  const port = useMemo(() => ({ open }), [open]);
  return (
    <ImageZoomContext.Provider value={port}>
      {props.children}
      {state === undefined ? null : (
        <ImageLightbox
          open={state.open}
          items={state.items}
          index={state.index}
          onIndex={(index) =>
            setState((current) => (current === undefined ? current : { ...current, index }))
          }
          onClose={close}
        />
      )}
    </ImageZoomContext.Provider>
  );
}
