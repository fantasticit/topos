export const MAX_AUDIO_BYTES = 16 * 1024 * 1024;
/** 单次录音时长上限（初稿 U13：按来源接口限制取 10 分钟），到点自动结束并转写。 */
export const MAX_RECORDING_MINUTES = 10;
export const MAX_RECORDING_MS = MAX_RECORDING_MINUTES * 60 * 1000;
/** 码率定在语音够用的档位，使时长上限内的录音远低于音频大小上限。 */
const AUDIO_BITS_PER_SECOND = 64_000;
const MIME_TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'];

export interface AudioRecorderEnvironment {
  getUserMedia(): Promise<MediaStream>;
  createRecorder(stream: MediaStream, options: MediaRecorderOptions): MediaRecorder;
  supportsMime(type: string): boolean;
}
export interface RecordingSnapshot {
  phase: 'idle' | 'requesting' | 'recording' | 'stopping' | 'finished' | 'failed';
  startedAt: number | null;
  error: string;
  /** 本次录音因达到时长上限而自动结束。 */
  limited: boolean;
}
export function supportsAudioRecording(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined' &&
    MIME_TYPES.some((type) => MediaRecorder.isTypeSupported(type))
  );
}
function browserEnvironment(): AudioRecorderEnvironment {
  return {
    getUserMedia: () => navigator.mediaDevices.getUserMedia({ audio: true, video: false }),
    createRecorder: (stream, options) => new MediaRecorder(stream, options),
    supportsMime: (type) =>
      typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type),
  };
}

/** 音轨只属于本次录音；授权迟到、取消、编码错误也必须回收。 */
class AudioRecorder {
  private snapshot: RecordingSnapshot = {
    phase: 'idle',
    startedAt: null,
    error: '',
    limited: false,
  };
  private limited = false;
  private listeners = new Set<() => void>();
  private generation = 0;
  private recorder: MediaRecorder | undefined;
  private stream: MediaStream | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private reject: ((error: unknown) => void) | undefined;
  constructor(private environment: AudioRecorderEnvironment) {}
  read = () => this.snapshot;
  currentStream = () => this.stream;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(phase: RecordingSnapshot['phase'], error = '') {
    this.snapshot = {
      phase,
      startedAt: phase === 'recording' ? Date.now() : null,
      error,
      limited: this.limited,
    };
    this.listeners.forEach((listener) => listener());
  }
  private release() {
    clearTimeout(this.timer);
    this.timer = undefined;
    const recorder = this.recorder;
    this.recorder = undefined;
    if (recorder) {
      recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          /* 设备已断开时仍须释放轨道。 */
        }
      }
    }
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = undefined;
    this.reject = undefined;
  }
  record(): Promise<Blob> {
    if (this.reject) {
      return Promise.reject(new Error('VOICE_RECORDING_ACTIVE'));
    }
    const mime = MIME_TYPES.find((type) => this.environment.supportsMime(type));
    if (!mime) {
      this.publish('failed', 'VOICE_RECORDING_UNSUPPORTED');
      return Promise.reject(new Error('VOICE_RECORDING_UNSUPPORTED'));
    }
    const current = ++this.generation;
    this.limited = false;
    this.publish('requesting');
    return new Promise((resolve, reject) => {
      this.reject = reject;
      void this.acquire(current, mime, resolve).catch((error: unknown) => {
        if (current !== this.generation) {
          return;
        }
        this.release();
        this.publish(
          'failed',
          error instanceof Error ? `${error.name}:${error.message}` : 'VOICE_RECORDING_FAILED',
        );
        reject(error);
      });
    });
  }
  private async acquire(current: number, mime: string, resolve: (blob: Blob) => void) {
    const stream = await this.environment.getUserMedia();
    if (current !== this.generation) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    this.stream = stream;
    const recorder = this.environment.createRecorder(stream, {
      mimeType: mime,
      audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
    });
    this.recorder = recorder;
    const chunks: Blob[] = [];
    let bytes = 0;
    recorder.ondataavailable = (event) => {
      if (current !== this.generation) {
        return;
      }
      bytes += event.data.size;
      if (bytes > MAX_AUDIO_BYTES) {
        this.fail('VOICE_AUDIO_TOO_LARGE');
      } else if (event.data.size > 0) {
        chunks.push(event.data);
      }
    };
    recorder.onerror = () => this.fail('VOICE_RECORDING_FAILED');
    recorder.onstop = () => {
      if (current !== this.generation) {
        return;
      }
      if (bytes === 0) {
        this.fail('VOICE_AUDIO_EMPTY');
        return;
      }
      const blob = new Blob(chunks, { type: recorder.mimeType.split(';')[0] ?? mime });
      this.release();
      this.publish('finished');
      resolve(blob);
    };
    recorder.start(1000);
    this.publish('recording');
    this.timer = setTimeout(() => {
      this.limited = true;
      this.stop();
    }, MAX_RECORDING_MS);
  }
  private fail(code: string) {
    const reject = this.reject;
    this.generation++;
    this.release();
    this.publish('failed', code);
    reject?.(new Error(code));
  }
  stop() {
    if (this.recorder?.state !== 'recording') {
      return;
    }
    this.publish('stopping');
    try {
      this.recorder.stop();
    } catch {
      this.fail('VOICE_RECORDING_FAILED');
    }
  }
  cancel() {
    const reject = this.reject;
    this.generation++;
    this.release();
    this.publish('idle');
    reject?.(new DOMException('录音已取消', 'AbortError'));
  }
}
export function createAudioRecorder(environment = browserEnvironment()) {
  return new AudioRecorder(environment);
}
