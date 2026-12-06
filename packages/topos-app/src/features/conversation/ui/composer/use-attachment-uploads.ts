import { useRef, useState } from 'react';
import type {
  AttachOutcome,
  UploadFeedback,
} from '@/features/conversation/model/composer/attachments.js';
import type { Mention } from '@/shared/lib/mention.js';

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

/**
 * **没传上的那一份（U14）**：留在附件区，可重试、可移除。`reason` 是宿主写给用户的那句
 * 原话（没有即说不出原因），悬停或聚焦时显示。
 */
export interface FailedUpload {
  readonly id: number;
  readonly scope?: string | undefined;
  readonly name: string;
  readonly reason?: string | undefined;
  readonly retry: () => void;
  readonly remove: () => void;
}

/** 一次可以重来的上传：名字、大小（给得出才有进度）与真正去传的那一下。 */
export interface UploadJob {
  readonly name: string;
  readonly total?: number | undefined;
  readonly start: (feedback?: UploadFeedback) => Promise<AttachOutcome>;
}

export function useAttachmentUploads(scope?: string) {
  const [uploads, setUploads] = useState<readonly AttachmentUpload[]>([]);
  const [failures, setFailures] = useState<readonly FailedUpload[]>([]);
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
  /**
   * 传一份，成了交给 `place`；没成就把它留成一条可重试的失败。**用户自己取消的不算失败**
   * ——他刚按了取消，再摆一条「上传失败」是在跟他唱反调。
   */
  const run = async (job: UploadJob, place: (mention: Mention) => void): Promise<void> => {
    const tracked = track(job.name, job.total);
    let outcome: AttachOutcome;
    try {
      outcome = await job.start(tracked.feedback);
    } catch {
      outcome = { kind: 'failed' };
    } finally {
      tracked.finish();
    }
    if (outcome.kind === 'attached') {
      place(outcome.mention);
      return;
    }
    if (tracked.feedback?.signal.aborted === true) {
      return;
    }
    const id = ++sequence.current;
    const drop = () => setFailures((current) => current.filter((one) => one.id !== id));
    setFailures((current) => [
      ...current,
      {
        id,
        scope,
        name: job.name,
        reason: outcome.kind === 'refused' ? outcome.message : undefined,
        retry: () => {
          drop();
          void run(job, place);
        },
        remove: drop,
      },
    ]);
  };
  return {
    uploads: uploads.filter((one) => one.scope === scope),
    failures: failures.filter((one) => one.scope === scope),
    track,
    run,
  };
}
