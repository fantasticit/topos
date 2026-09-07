import { Image } from 'antd';
import { useState } from 'react';
import type { ImageProps } from 'antd';

/** 缩略图双击或键盘打开预览，预览层继续使用 Ant Design 的缩放与退出交互。 */
export function ZoomableImage(props: Pick<ImageProps, 'src' | 'alt' | 'onError'>) {
  const [open, setOpen] = useState(false);
  return (
    <Image
      {...props}
      role="button"
      tabIndex={0}
      aria-label={`放大图片：${props.alt || '图片'}`}
      referrerPolicy="no-referrer"
      loading="lazy"
      styles={{
        root: { maxWidth: '100%' },
        image: { maxWidth: '100%', height: 'auto', cursor: 'zoom-in' },
        popup: {
          mask: { background: 'hsl(var(--image-viewer-background) / 0.98)' },
          footer: { maxWidth: 'calc(100vw - 24px)', bottom: 12 },
          actions: {
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: 4,
            padding: '4px 12px',
            borderRadius: 16,
            background: 'hsl(var(--image-viewer-foreground) / 0.12)',
            color: 'hsl(var(--image-viewer-foreground))',
          },
          close: {
            background: 'hsl(var(--image-viewer-foreground) / 0.12)',
            color: 'hsl(var(--image-viewer-foreground))',
          },
        },
      }}
      onDoubleClick={() => setOpen(true)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          setOpen(true);
        }
      }}
      preview={open ? { open: true, onOpenChange: setOpen } : false}
    />
  );
}
