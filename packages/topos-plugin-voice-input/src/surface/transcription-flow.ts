import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

interface AudioInput {
  audioBase64: string;
  mediaType: string;
  language: string;
}
/** 转写失败的两类：来源没完成（可重试）与没听到内容（录音本身无效）。 */
export type TranscriptionFailure = 'service' | 'empty';
/** 转写完成后：先审阅、插入草稿、或插入并发送任务。 */
export type FinishMode = 'review' | 'apply' | 'submit';
export interface TranscriptionSnapshot {
  phase: 'idle' | 'transcribing' | 'review' | 'cancelled' | 'failed' | 'applied';
  /** 回填未成功时保留的文字，供用户复制。 */
  text: string;
  /** 回填未成功时的说明。 */
  error: string;
  failure?: TranscriptionFailure;
  /** 本次转写的来源展示名，宿主回报缺席时为空。 */
  source: string;
  /** 来源返回的原文，只在证据层展示。 */
  detail: string;
}
const IDLE: TranscriptionSnapshot = { phase: 'idle', text: '', error: '', source: '', detail: '' };

interface JobResult {
  state: string;
  text?: string;
  source?: string;
  detail?: string;
}

/** 仅持有本次音频与草稿凭证；取消、销毁后不接受迟到结果。 */
class TranscriptionFlow {
  private snapshot: TranscriptionSnapshot = IDLE;
  private generation = 0;
  private pendingId: string | undefined;
  private ticket: unknown;
  private applying = false;
  private listeners = new Set<() => void>();
  constructor(
    private client: Pick<PluginSurfaceClient, 'call' | 'callControl'>,
    private newId: () => string,
  ) {}
  read = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(next: Partial<TranscriptionSnapshot> & Pick<TranscriptionSnapshot, 'phase'>) {
    this.snapshot = { ...IDLE, ...next };
    this.listeners.forEach((listener) => listener());
  }
  async cancel() {
    this.generation++;
    this.ticket = undefined;
    const id = this.pendingId;
    this.pendingId = undefined;
    this.publish({ phase: 'cancelled' });
    if (id !== undefined) {
      await this.client
        .callControl('voice-input.transcription.cancel', { id })
        .catch(() => undefined);
    }
  }
  /** `finish` 在转写返回时才读：录音中途改成「转写并发送」也能生效；缺省先审阅。 */
  async start(loadAudio: () => Promise<AudioInput>, options?: { finish: () => FinishMode }) {
    if (this.snapshot.phase === 'transcribing' || this.applying) {
      return;
    }
    const current = ++this.generation;
    this.publish({ phase: 'transcribing' });
    let result: JobResult | undefined;
    try {
      const target = (await this.client.call('composer.captureInput')) as { ticket: unknown };
      if (current !== this.generation) {
        return;
      }
      if (target.ticket === null || target.ticket === undefined) {
        throw new Error('NO_TARGET');
      }
      const audio = await loadAudio();
      if (current !== this.generation) {
        return;
      }
      this.ticket = target.ticket;
      const id = this.newId();
      this.pendingId = id;
      result = (await this.client.callControl('voice-input.transcription.start', {
        ...audio,
        id,
      })) as JobResult;
    } catch {
      result = undefined;
    }
    if (current !== this.generation) {
      return;
    }
    this.pendingId = undefined;
    await this.settle(current, result, options?.finish ?? (() => 'review'));
  }
  private async settle(current: number, result: JobResult | undefined, finish: () => FinishMode) {
    const text = result?.text?.trim() ?? '';
    const evidence = { source: result?.source ?? '', detail: result?.detail ?? '' };
    if (result?.state !== 'completed' || text === '') {
      this.publish({
        phase: 'failed',
        failure: result?.state === 'completed' ? 'empty' : 'service',
        ...evidence,
      });
      return;
    }
    this.publish({ phase: 'review', text, ...evidence });
    const mode = finish();
    if (mode !== 'review' && current === this.generation) {
      await this.apply(text, mode === 'submit');
    }
  }
  async apply(text: string, submit = false) {
    if (this.snapshot.phase !== 'review' || !text.trim() || text.length > 32000 || this.applying) {
      return;
    }
    const current = this.generation;
    const { source } = this.snapshot;
    this.applying = true;
    try {
      const result = (await this.client.call(
        submit ? 'composer.submitInput' : 'composer.applyInput',
        { ticket: this.ticket, text },
      )) as { accepted: boolean; applied?: boolean };
      if (current !== this.generation) {
        return;
      }
      this.publish(
        result.accepted || result.applied === true
          ? { phase: 'applied', source }
          : {
              phase: 'review',
              text,
              source,
              error: '目标草稿已变化，未插入文字。请复制审阅内容，或重新转写。',
            },
      );
    } catch {
      if (current === this.generation) {
        this.publish({
          phase: 'review',
          text,
          source,
          error: '文字未插入，请检查当前任务后重试。',
        });
      }
    } finally {
      this.applying = false;
    }
  }
  dispose() {
    this.listeners.clear();
    void this.cancel();
  }
}
export function createTranscriptionFlow(
  client: Pick<PluginSurfaceClient, 'call' | 'callControl'>,
  newId: () => string,
) {
  return new TranscriptionFlow(client, newId);
}
