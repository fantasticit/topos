import { Button } from '@topos/ui/controls.js';
import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';
import { useEffect, useState } from 'react';
import { resolveWikiLink } from '@topos/plugin-wiki/browser';
import { ZoomableImage } from '@topos/ui/shared/ui/ZoomableImage.js';
import { MarkdownLink } from '@topos/ui/shared/ui/MentionText.js';
import styles from './wiki-media.module.css';

export function WikiImage(props: {
  src: string;
  alt: string;
  from: string;
  paths: readonly string[];
  image?: ((path: string) => Promise<string>) | undefined;
  onLocal: (path: string) => void;
}) {
  const { image, src } = props;
  const remote = /^https?:\/\//i.test(props.src);
  const target = remote ? null : resolveWikiLink(props.src, props.from, props.paths);
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const reading = !remote && !error && url === undefined;
  const showPlaceholder = useWaitIndicator(reading, undefined, 0);
  useEffect(() => {
    let active = true;
    setError(false);
    setUrl(undefined);
    if (remote) {
      setUrl(src);
    } else if (target !== null && image !== undefined) {
      void image(target)
        .then((value) => {
          if (active) {
            setUrl(value);
          }
        })
        .catch(() => {
          if (active) {
            setError(true);
          }
        });
    } else {
      setError(true);
    }
    return () => {
      active = false;
    };
  }, [src, image, target, remote, revision]);
  return (
    <span className={styles.image} aria-busy={reading}>
      {error ? (
        <span className={styles.imageError} role="status">
          图片加载失败。
          <Button type="link" onClick={() => setRevision((value) => value + 1)}>
            重试
          </Button>
          {remote ? (
            <MarkdownLink href={props.src}>打开图片来源</MarkdownLink>
          ) : (
            <Button type="link" onClick={() => props.onLocal(props.src)}>
              查看图片资料
            </Button>
          )}
        </span>
      ) : null}
      {reading ? (
        <span
          className={styles.imageSlot}
          aria-hidden="true"
          data-wiki-image-placeholder={showPlaceholder}
        />
      ) : null}
      {!error && url !== undefined ? (
        <ZoomableImage
          key={`${url}:${revision}`}
          src={url}
          alt={props.alt}
          onError={() => setError(true)}
        />
      ) : null}
    </span>
  );
}
