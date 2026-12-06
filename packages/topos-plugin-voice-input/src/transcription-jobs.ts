import { createVoiceLibrary } from './library.js';
import type { DocStore } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { transcribeAudio, VOICE_MODEL_SLOT, VoiceServiceError } from './transcription.js';

export interface TranscriptionJob {
  readonly id: string;
  readonly state: 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
  readonly text?: string;
  readonly reason?: string;
  /** 本次转写发往的来源展示名。 */
  readonly source?: string;
  /** 来源返回的原文，失败时供证据层展示。 */
  readonly detail?: string;
  readonly target?: Readonly<Record<string, unknown>>;
}
function idOf(params: Record<string, unknown>): string {
  if (typeof params.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(params.id)) {
    throw new Error('VOICE_REQUEST_INVALID');
  }
  return params.id;
}
function audioOf(params: Record<string, unknown>): Uint8Array {
  if (
    typeof params.audioBase64 !== 'string' ||
    params.audioBase64.length > 22_369_624 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(params.audioBase64)
  ) {
    throw new Error('VOICE_AUDIO_INVALID');
  }
  return new Uint8Array(Buffer.from(params.audioBase64, 'base64'));
}

/** 每次激活独占在途操作；文档用于去重与崩溃后明确中断，不持久化录音。 */
export function createTranscriptionJobs() {
  const active = new WeakMap<DocStore, Map<string, AbortController>>();
  const controllers = (docs: DocStore) => {
    let value = active.get(docs);
    if (value === undefined) {
      value = new Map();
      active.set(docs, value);
    }
    return value;
  };
  const read = async (docs: DocStore, id: string): Promise<TranscriptionJob | undefined> => {
    const raw = await docs.read(`jobs/${id}.json`);
    return raw === null ? undefined : (JSON.parse(raw) as TranscriptionJob);
  };
  return {
    async handle(
      context: PluginControlContext,
      docs: DocStore,
      method: string,
      params: Record<string, unknown>,
    ) {
      const id = idOf(params);
      const pending = controllers(docs);
      if (method === 'voice-input.transcription.cancel') {
        pending.get(id)?.abort();
        return { cancelled: pending.has(id) };
      }
      if (method === 'voice-input.transcription.read') {
        const job = await read(docs, id);
        if (job?.state !== 'running' || pending.has(id)) {
          return job ?? null;
        }
        const interrupted = { ...job, state: 'interrupted' as const };
        await docs.write(`jobs/${id}.json`, JSON.stringify(interrupted));
        return interrupted;
      }
      if (method !== 'voice-input.transcription.start') {
        throw new Error('VOICE_METHOD_INVALID');
      }
      if (context.modelCalls?.invokeSelected === undefined) {
        throw new Error('VOICE_MODEL_CALL_UNAVAILABLE');
      }
      const audio = audioOf(params);
      const abort = new AbortController();
      if (pending.has(id)) {
        throw new Error('VOICE_REQUEST_ACTIVE');
      }
      pending.set(id, abort);
      try {
        return await runJob(context, docs, params, id, audio, abort, read);
      } finally {
        pending.delete(id);
      }
    },
  };
}

async function runJob(
  context: PluginControlContext,
  docs: DocStore,
  params: Record<string, unknown>,
  id: string,
  audio: Uint8Array,
  abort: AbortController,
  read: (docs: DocStore, id: string) => Promise<TranscriptionJob | undefined>,
): Promise<TranscriptionJob> {
  if (docs.runExclusive === undefined) {
    throw new Error('VOICE_LOCK_UNAVAILABLE');
  }
  const prior = await docs.runExclusive(`jobs/${id}.json`, async () => {
    const existing = await read(docs, id);
    if (existing !== undefined) {
      return existing;
    }
    context.signal?.throwIfAborted();
    await docs.write(`jobs/${id}.json`, JSON.stringify({ id, state: 'running' }));
    return undefined;
  });
  if (prior !== undefined) {
    return prior;
  }
  const signal =
    context.signal === undefined ? abort.signal : AbortSignal.any([abort.signal, context.signal]);
  const library = createVoiceLibrary(docs);
  const { historyEpoch, historyEnabled } = await library.read();
  const calls = context.modelCalls!;
  const source = (await calls.selectSource?.(VOICE_MODEL_SLOT))?.sourceName;
  let job: TranscriptionJob;
  try {
    const text = await calls.invokeSelected!(
      VOICE_MODEL_SLOT,
      transcribeAudio,
      {
        audio,
        mediaType: String(params.mediaType),
        language: languageOf(params.language),
      },
      signal,
    );
    signal.throwIfAborted();
    job = { id, state: 'completed', text, ...(source === undefined ? {} : { source }) };
  } catch (error) {
    job = signal.aborted ? { id, state: 'cancelled' } : failedJob(id, error, source);
  }
  const metadata = {
    id: job.id,
    state: job.state,
    ...(job.reason === undefined ? {} : { reason: job.reason }),
  };
  await docs.write(`jobs/${id}.json`, JSON.stringify(metadata));
  if (historyEnabled && job.state === 'completed' && job.text !== undefined) {
    try {
      await library.append(job.text, historyEpoch);
    } catch {
      return { ...job, reason: 'VOICE_HISTORY_UNAVAILABLE' };
    }
  }
  return job;
}
/** 失败带上来源名与对方原文（只回给界面，不落盘）。 */
function failedJob(id: string, error: unknown, source: string | undefined): TranscriptionJob {
  const reason =
    error instanceof Error && /^VOICE_[A-Z_0-9]+$/.test(error.message)
      ? error.message
      : 'VOICE_TRANSCRIPTION_FAILED';
  let detail: string | undefined;
  if (error instanceof VoiceServiceError) {
    detail = error.detail;
  } else if (error instanceof Error && reason === 'VOICE_TRANSCRIPTION_FAILED') {
    detail = error.message;
  }
  return {
    id,
    state: 'failed',
    reason,
    ...(source === undefined ? {} : { source }),
    ...(detail === undefined || detail === '' ? {} : { detail }),
  };
}
function languageOf(value: unknown): 'auto' | 'zh-CN' | 'en' {
  if (value === undefined || value === 'auto') {
    return 'auto';
  }
  if (value === 'en' || value === 'zh-CN') {
    return value;
  }
  throw new Error('VOICE_LANGUAGE_INVALID');
}
