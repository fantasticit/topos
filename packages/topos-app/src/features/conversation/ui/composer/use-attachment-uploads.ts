import { useRef, useState } from 'react';
import type { UploadFeedback } from '@/features/conversation/model/composer/attachments.js';

export interface AttachmentUpload {
  readonly id: number;
  readonly scope?: string | undefined;
  readonly name: string;
  readonly confirmed: number;
  readonly secondsLeft?: number | undefined;
  readonly total?: number | undefined;
  readonly cancel?: (() => void) | undefined;
  readonly phase: 'copying' | 'uploading' | 'cancelling' | 'committing';
}

export interface TrackedUpload {
  readonly feedback?: UploadFeedback | undefined;
  readonly finish: () => void;
}

export function useAttachmentUploads(scope?: string) {
  const [uploads, setUploads] = useState<readonly AttachmentUpload[]>([]);
  const sequence = useRef(0);
  const track = (name: string, total?: number): TrackedUpload => {
    const id = ++sequence.current;
    const controller = new AbortController();
    const startedAt = performance.now();
    const update = (change: Partial<AttachmentUpload>) => {
      setUploads((current) => current.map((one) => (one.id === id ? { ...one, ...change } : one)));
    };
    const cancel = () => {
      controller.abort();
      update({ phase: 'cancelling', cancel: undefined });
    };
    setUploads((current) => [
      ...current,
      {
        id,
        scope,
        name,
        total,
        confirmed: 0,
        phase: total === undefined ? 'copying' : 'uploading',
        cancel: total === undefined ? undefined : cancel,
      },
    ]);
    return {
      feedback:
        total === undefined
          ? undefined
          : {
              signal: controller.signal,
              onProgress: (confirmed) => {
                const elapsed = (performance.now() - startedAt) / 1000;
                const secondsLeft =
                  elapsed >= 1 && confirmed > 0
                    ? Math.ceil(((total - confirmed) / confirmed) * elapsed)
                    : undefined;
                update({ confirmed, secondsLeft });
              },
              onFinalizing: () => update({ phase: 'committing', cancel: undefined }),
            },
      finish: () => setUploads((current) => current.filter((one) => one.id !== id)),
    };
  };
  return { uploads: uploads.filter((one) => one.scope === scope), track };
}
