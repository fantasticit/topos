import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { randomSurfaceId, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { createTranscriptionFlow, type TranscriptionFailure } from './transcription-flow.js';
import { createAudioRecorder } from './audio-recorder.js';
import { audioInput, recordingFailure } from './audio-input.js';
import { useAudioLevels } from './use-audio-level.js';
import {
  readVoiceReadiness,
  useFinishIntent,
  useRecordingClock,
  useVoiceLifecycle,
  useVoiceCompletion,
} from './voice-composer-lifecycle.js';

/** 输入框替换区此刻该画哪一屏；`idle` 时只有麦克风按钮。 */
export type VoiceView =
  | { readonly kind: 'idle' }
  | { readonly kind: 'preparing' }
  | { readonly kind: 'recording'; readonly seconds: number; readonly levels: readonly number[] }
  | { readonly kind: 'transcribing'; readonly limited: boolean; readonly submitting: boolean }
  | { readonly kind: 'failed'; readonly failure: TranscriptionFailure; readonly detail: string }
  | { readonly kind: 'review'; readonly text: string; readonly error: string }
  | { readonly kind: 'microphone'; readonly permission: boolean; readonly text: string };

function viewOf(input: {
  active: boolean;
  capture: ReturnType<ReturnType<typeof createAudioRecorder>['read']>;
  state: ReturnType<ReturnType<typeof createTranscriptionFlow>['read']>;
  seconds: number;
  levels: readonly number[];
  submitting: boolean;
}): VoiceView {
  const { active, capture, state } = input;
  if (!active) {
    return { kind: 'idle' };
  }
  if (capture.phase === 'failed') {
    return { kind: 'microphone', ...recordingFailure(capture.error) };
  }
  if (capture.phase === 'requesting') {
    return { kind: 'preparing' };
  }
  if (capture.phase === 'recording') {
    return { kind: 'recording', seconds: input.seconds, levels: input.levels };
  }
  if (state.phase === 'failed') {
    return { kind: 'failed', failure: state.failure ?? 'service', detail: state.detail };
  }
  if (state.phase === 'review') {
    return { kind: 'review', text: state.text, error: state.error };
  }
  return { kind: 'transcribing', limited: capture.limited, submitting: input.submitting };
}

export function useVoiceComposer(client: PluginSurfaceClient) {
  const flow = useMemo(() => createTranscriptionFlow(client, randomSurfaceId), [client]);
  const recorder = useMemo(() => createAudioRecorder(), []);
  const state = useSyncExternalStore(flow.subscribe, flow.read);
  const capture = useSyncExternalStore(recorder.subscribe, recorder.read);
  const [active, setActive] = useState(false);
  /** 无可转写来源时弹出的指引；不录音。 */
  const [unavailable, setUnavailable] = useState(false);
  const [source, setSource] = useState('');
  const seconds = useRecordingClock(capture.startedAt);
  const audio = useRef<Blob | undefined>(undefined);
  const language = useRef('auto');
  const generation = useRef(0);
  const levels = useAudioLevels(
    capture.phase === 'recording' ? recorder.currentStream() : undefined,
  );
  const { intent, submitting, setIntent } = useFinishIntent();
  const finishOptions = { finish: () => intent.current };
  const close = useCallback(() => {
    setActive(false);
    void client.call('composer.presentInput', { active: false }).catch(() => undefined);
  }, [client]);
  const cancel = () => {
    generation.current++;
    setIntent('apply');
    void flow.cancel();
    recorder.cancel();
    audio.current = undefined;
    close();
  };
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  useVoiceLifecycle({ client, flow, recorder, generation, audio, cancel: cancelRef });
  useVoiceCompletion(state.phase, audio, setIntent, close);
  /** 不给音频就现录；所用音频留作重试。 */
  const transcribe = (input?: Blob) =>
    flow.start(async () => {
      audio.current = input ?? (await recorder.record());
      return { ...(await audioInput(audio.current)), language: language.current };
    }, finishOptions);
  const record = async (own: number) => {
    const result = (await client.call('composer.presentInput', { active: true })) as {
      accepted: boolean;
    };
    if (own !== generation.current || !result.accepted) {
      return;
    }
    setActive(true);
    await transcribe();
  };
  /** 改用音频文件：放下当前录音（或失败的那段），在同一个替换区里转写所选文件。 */
  const chooseFile = async (file: Blob) => {
    setIntent('apply');
    await flow.cancel();
    recorder.cancel();
    await transcribe(file);
  };
  /** 点麦克风：现查一次就绪，避免用户刚在设置里添加来源后仍看到旧状态。 */
  const press = async () => {
    if (active) {
      return;
    }
    const own = ++generation.current;
    const readiness = await readVoiceReadiness(client);
    if (own !== generation.current) {
      return;
    }
    if (readiness.source === undefined) {
      setUnavailable(true);
      return;
    }
    setSource(readiness.source);
    language.current = readiness.language;
    await record(own).catch(() => {
      if (own === generation.current) {
        close();
      }
    });
  };
  /** 重试只插入草稿，不恢复上一次的发送意图。 */
  const retry = async () => {
    if (audio.current !== undefined) {
      setIntent('apply');
      await transcribe(audio.current);
    }
  };
  const finish = (send = false) => {
    if (recorder.read().phase === 'recording') {
      setIntent(send ? 'submit' : 'apply');
      recorder.stop();
    }
  };
  return {
    view: viewOf({ active, capture, state, seconds, levels, submitting }),
    /** 优先取本次转写回报的来源；回报缺席时用开始录音时挑中的那一个。 */
    source: state.source || source,
    unavailable,
    closeUnavailable: () => setUnavailable(false),
    press,
    finish,
    cancel,
    retry,
    chooseFile,
  };
}
