import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

interface AudioInput {
  audioBase64: string;
  mediaType: string;
  language: string;
}
export interface TranscriptionSnapshot {
  phase: 'idle' | 'transcribing' | 'review' | 'cancelled' | 'failed' | 'applied';
  text: string;
  error: string;
}

/** 仅持有本次音频与草稿凭证；取消、销毁后不接受迟到结果。 */
class TranscriptionFlow {
  private snapshot: TranscriptionSnapshot = { phase: 'idle', text: '', error: '' };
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
  private publish(next: TranscriptionSnapshot) {
    this.snapshot = next;
    this.listeners.forEach((listener) => listener());
  }
  async cancel() {
    this.generation++;
    this.ticket = undefined;
    const id = this.pendingId;
    this.pendingId = undefined;
    this.publish({ phase: 'cancelled', text: '', error: '' });
    if (id !== undefined) {
      await this.client
        .callControl('voice-input.transcription.cancel', { id })
        .catch(() => undefined);
    }
  }
  async start(
    loadAudio: () => Promise<AudioInput>,
    options?: { finish: () => 'review' | 'apply' | 'submit' },
  ) {
    if (this.snapshot.phase === 'transcribing' || this.applying) {
      return;
    }
    const current = ++this.generation;
    this.publish({ phase: 'transcribing', text: '', error: '' });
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
      const result = (await this.client.callControl('voice-input.transcription.start', {
        ...audio,
        id,
      })) as { state: string; text?: string };
      if (current !== this.generation) {
        return;
      }
      this.pendingId = undefined;
      if (result.state !== 'completed' || !result.text?.trim()) {
        throw new Error(result.state === 'completed' ? 'NO_RESULT' : 'TRANSCRIPTION_FAILED');
      }
      this.publish({ phase: 'review', text: result.text, error: '' });
      const finish = options?.finish() ?? 'review';
      if (finish !== 'review' && current === this.generation) {
        await this.apply(result.text, finish === 'submit');
      }
    } catch (error) {
      if (current === this.generation) {
        this.pendingId = undefined;
        this.publish({
          phase: 'failed',
          text: '',
          error:
            error instanceof Error && error.message === 'NO_RESULT'
              ? '未检测到语音，请重新录音。'
              : '转写未完成。请检查模型连接、音频格式与当前任务后重试。',
        });
      }
    }
  }
  async apply(text: string, submit = false) {
    if (this.snapshot.phase !== 'review' || !text.trim() || text.length > 32000 || this.applying) {
      return;
    }
    const current = this.generation;
    this.applying = true;
    try {
      const result = (await this.client.call(
        submit ? 'composer.submitInput' : 'composer.applyInput',
        {
          ticket: this.ticket,
          text,
        },
      )) as { accepted: boolean; applied?: boolean };
      if (current !== this.generation) {
        return;
      }
      this.publish(
        result.accepted || result.applied === true
          ? { phase: 'applied', text: '', error: '' }
          : {
              phase: 'review',
              text,
              error: '目标草稿已变化，未插入文字。请复制审阅内容，或重新转写。',
            },
      );
    } catch {
      if (current === this.generation) {
        this.publish({ phase: 'review', text, error: '文字未插入，请检查当前任务后重试。' });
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
