import { useEffect, useRef, useState } from 'react';

import type { CandidateImageRef } from '../model/mention-sources.js';
import { toneOfName } from '@/shared/lib/agent-identity.js';
import styles from './candidate-avatar.module.css';

/** 候选图像按需读取；固定盒子和同名首字在加载/失败时保持行高。 */
export function CandidateAvatar(props: {
  id: string;
  label: string;
  image?: CandidateImageRef | undefined;
  tone?: string | undefined;
  readImage?: ((ref: CandidateImageRef) => Promise<string | undefined>) | undefined;
  cachedImage?: ((ref: CandidateImageRef) => string | undefined) | undefined;
  invalidateImage?: ((ref: CandidateImageRef) => void) | undefined;
}) {
  const ref = props.image;
  const latestRef = useRef(ref);
  latestRef.current = ref;
  const failedKey = useRef<string | undefined>(undefined);
  const slotRef = useRef<HTMLSpanElement>(null);
  const readImage = props.readImage;
  const cachedImage = props.cachedImage;
  const source = useRef({ readImage, cachedImage, epoch: 0 });
  if (source.current.readImage !== readImage || source.current.cachedImage !== cachedImage) {
    source.current = { readImage, cachedImage, epoch: source.current.epoch + 1 };
  }
  const key =
    ref === undefined
      ? undefined
      : JSON.stringify([ref.owner, ref.read, ref.params, ref.revision, source.current.epoch]);
  const [loaded, setLoaded] = useState<{ key: string | undefined; url: string | undefined }>(
    () => ({
      key,
      url: ref === undefined ? undefined : cachedImage?.(ref),
    }),
  );
  const [seen, setSeen] = useState<{ key: string | undefined; visible: boolean }>(() => ({
    key,
    visible: typeof IntersectionObserver === 'undefined',
  }));
  const visible = seen.key === key ? seen.visible : typeof IntersectionObserver === 'undefined';
  let url = loaded.url;
  if (loaded.key !== key) {
    url = ref === undefined ? undefined : cachedImage?.(ref);
  }
  useEffect(() => {
    const slot = slotRef.current;
    if (slot === null || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      const inView = entries.some((entry) => entry.isIntersecting);
      setSeen((previous) =>
        previous.key === key && previous.visible === inView ? previous : { key, visible: inView },
      );
      if (!inView) {
        setLoaded({ key, url: undefined });
      }
    });
    observer.observe(slot);
    return () => observer.disconnect();
  }, [key]);
  useEffect(() => {
    const currentRef = latestRef.current;
    if (
      !visible ||
      currentRef === undefined ||
      readImage === undefined ||
      failedKey.current === key
    ) {
      return;
    }
    let live = true;
    void readImage(currentRef)
      .catch(() => undefined)
      .then((found) => {
        if (live) {
          if (found === undefined) {
            failedKey.current = key;
          }
          setLoaded({ key, url: found });
        }
      });
    return () => {
      live = false;
    };
  }, [key, readImage, visible]);
  if (!visible) {
    url = undefined;
  }
  return (
    <span className={styles.avatarSlot} ref={slotRef} aria-hidden="true">
      {url === undefined ? (
        <span className={styles.avatar} data-tone={props.tone ?? toneOfName(props.id)}>
          {props.label.trim().slice(0, 1).toLocaleUpperCase()}
        </span>
      ) : (
        <img
          className={styles.avatarImage}
          src={url}
          alt=""
          onError={() => {
            failedKey.current = key;
            if (ref !== undefined) {
              props.invalidateImage?.(ref);
            }
            setLoaded({ key, url: undefined });
          }}
        />
      )}
    </span>
  );
}
