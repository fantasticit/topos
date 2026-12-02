import { File, Film as FilmStrip, Image as ImageIcon, X } from '@topos/ui/icons.js';
import { Button } from '@topos/ui/controls.js';
import { useContext, useEffect, useRef, useState, type SyntheticEvent } from 'react';

import { previewModeOf } from '@/features/file-preview/index.js';
import type { Mention } from '@/shared/lib/mention.js';
import { AttachmentPreviewContext, type AttachmentPreview } from './attachment-preview.js';
import styles from './attachment-cards.module.css';

const VISUAL_ICONS = { image: ImageIcon, video: FilmStrip };

export function AttachmentCards(props: {
  attachments: readonly Mention[];
  onRemove?: (id: string) => void;
  onOpen?: (id: string) => void;
}) {
  const port = useContext(AttachmentPreviewContext);
  const onOpen = port?.open ?? props.onOpen;
  const onRemove = props.onRemove;
  if (props.attachments.length === 0) {
    return null;
  }
  return (
    <ul className={styles.list} aria-label="附件" data-editable={props.onRemove !== undefined}>
      {props.attachments.map((file) => (
        <AttachmentCard
          key={file.id}
          file={file}
          {...(onOpen === undefined ? {} : { onOpen })}
          {...(onRemove === undefined ? {} : { onRemove })}
        />
      ))}
    </ul>
  );
}

function AttachmentCard(props: {
  file: Mention;
  onOpen?: (id: string) => void;
  onRemove?: (id: string) => void;
}) {
  const { file, onOpen, onRemove } = props;
  const name = file.id.split('/').at(-1) ?? file.label;
  const mode = previewModeOf('', name);
  const visual = mode === 'image' || mode === 'video';
  const cardRef = useRef<HTMLLIElement>(null);
  const port = useContext(AttachmentPreviewContext);
  const read = port?.read;
  const visible = useCardVisibility(cardRef, read !== undefined && visual);
  const preview = useAttachmentPreview(file.id, visible ? read : undefined);
  const body = (
    <AttachmentFace name={name} mode={mode} {...(preview === undefined ? {} : { preview })} />
  );
  return (
    <li ref={cardRef} className={styles.card} data-attachment-card={file.id} data-visual={visual}>
      {onOpen === undefined ? (
        <div className={styles.face ?? ''} title={name}>
          {body}
        </div>
      ) : (
        <Button
          type="text"
          htmlType="button"
          className={styles.face ?? ''}
          title={name}
          aria-label={`预览 ${name}`}
          onClick={() => onOpen(file.id)}
        >
          {body}
        </Button>
      )}
      {onRemove === undefined ? null : (
        <Button
          type="text"
          htmlType="button"
          className={styles.remove ?? ''}
          data-attachment-remove
          title={`移除 ${name}`}
          aria-label={`移除 ${name}`}
          onClick={() => onRemove(file.id)}
        >
          <X size={14} aria-hidden="true" />
        </Button>
      )}
    </li>
  );
}

function AttachmentFace(props: {
  name: string;
  mode: ReturnType<typeof previewModeOf>;
  preview?: AttachmentPreview;
}) {
  const { name, mode, preview } = props;
  const Icon = mode === 'image' || mode === 'video' ? VISUAL_ICONS[mode] : File;
  const extension = name.lastIndexOf('.') > 0 ? name.split('.').at(-1) : undefined;
  const fileType =
    extension !== undefined && /^[a-z0-9]{1,8}$/iu.test(extension)
      ? extension.toUpperCase()
      : '文件';
  return (
    <>
      <span className={styles.visual} aria-hidden="true">
        <Icon size={24} />
        {preview === undefined ? null : <AttachmentMedia preview={preview} />}
      </span>
      <span className={styles.identity}>
        <span className={styles.name}>{name}</span>
        {mode === 'image' || mode === 'video' ? null : (
          <span className={styles.type}>{fileType}</span>
        )}
      </span>
    </>
  );
}

function markReady(event: SyntheticEvent<HTMLImageElement | HTMLVideoElement>) {
  event.currentTarget.dataset['ready'] = 'true';
}

function hideMedia(event: SyntheticEvent<HTMLImageElement | HTMLVideoElement>) {
  delete event.currentTarget.dataset['ready'];
}

function AttachmentMedia({ preview }: { preview: AttachmentPreview }) {
  if (preview.kind === 'image') {
    return <img src={preview.url} alt="" decoding="async" onLoad={markReady} onError={hideMedia} />;
  }
  return (
    <video
      src={preview.url}
      muted
      playsInline
      preload="auto"
      onLoadedData={markReady}
      onError={hideMedia}
    />
  );
}

function useCardVisibility(
  ref: { readonly current: HTMLElement | null },
  enabled: boolean,
): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!enabled || ref.current === null || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(([entry]) =>
      setVisible(entry?.isIntersecting === true),
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [enabled, ref]);
  return enabled && (typeof IntersectionObserver === 'undefined' || visible);
}

type ReadPreview = NonNullable<React.ContextType<typeof AttachmentPreviewContext>>['read'];

function useAttachmentPreview(path: string, read?: ReadPreview) {
  const [loaded, setLoaded] = useState<{
    read: ReadPreview;
    path: string;
    preview: AttachmentPreview;
  }>();
  useEffect(() => {
    if (read === undefined) {
      return;
    }
    const controller = new AbortController();
    let acquired: AttachmentPreview | undefined;
    void read(path, controller.signal)
      .then((preview) => {
        if (controller.signal.aborted) {
          preview?.release?.();
        } else if (preview !== undefined) {
          acquired = preview;
          setLoaded({ read, path, preview });
        }
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
      acquired?.release?.();
      setLoaded(undefined);
    };
  }, [read, path]);
  return loaded?.read === read && loaded?.path === path ? loaded?.preview : undefined;
}
