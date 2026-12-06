import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { randomSurfaceId, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { createTranscriptionFlow } from './transcription-flow.js';
import { createAudioRecorder, supportsAudioRecording } from './audio-recorder.js';
import { audioInput, recordingError } from './audio-input.js';
import { useAudioLevels } from './use-audio-level.js';
import {
  useVoiceReadiness,
  useRecordingClock,
  useVoiceLifecycle,
  useVoiceCompletion,
} from './voice-composer-lifecycle.js';

export function useVoiceComposer(client: PluginSurfaceClient) {
  const flow = useMemo(() => createTranscriptionFlow(client, randomSurfaceId), [client]);
  const recorder = useMemo(() => createAudioRecorder(), []);
  const state = useSyncExternalStore(flow.subscribe, flow.read);
  const capture = useSyncExternalStore(recorder.subscribe, recorder.read);
  const { ready, language, refresh } = useVoiceReadiness(client);
  const [active, setActive] = useState(false);
  const [error, setError] = useState('');
  const seconds = useRecordingClock(capture.startedAt);
  const audio = useRef<Blob | undefined>(undefined);
  const finish = useRef<'apply' | 'submit'>('apply');
  const generation = useRef(0);
  const stream = recorder.currentStream();
  const levels = useAudioLevels(capture.phase === 'recording' ? stream : undefined);
  const close = useCallback(() => {
    setActive(false);
    void client.call('composer.presentInput', { active: false }).catch(() => undefined);
  }, [client]);
  const cancel = () => {
    generation.current++;
    finish.current = 'apply';
    void flow.cancel();
    recorder.cancel();
    audio.current = undefined;
    setError('');
    close();
  };
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  useVoiceLifecycle({ client, flow, recorder, generation, audio, cancel: cancelRef });
  useVoiceCompletion(state.phase, audio, finish, close);
  const start = async (blob?: Blob) => {
    if (active && state.phase === 'transcribing') {
      return;
    }
    const own = ++generation.current;
    const current = await refresh();
    if (own !== generation.current || current?.ready !== true) {
      return;
    }
    setError('');
    finish.current = 'apply';
    try {
      const result = (await client.call('composer.presentInput', { active: true })) as {
        accepted: boolean;
      };
      if (own !== generation.current) {
        return;
      }
      if (!result.accepted) {
        throw new Error('INPUT_UNAVAILABLE');
      }
      setActive(true);
      audio.current = blob;
      await flow.start(
        async () => {
          const input = blob ?? (await recorder.record());
          audio.current = input;
          return { ...(await audioInput(input)), language: current.language };
        },
        { finish: () => finish.current },
      );
    } catch {
      if (own === generation.current) {
        setError('输入框暂不可用，请返回当前任务后重试。');
        close();
      }
    }
  };
  const stop = (submit: boolean) => {
    if (recorder.read().phase === 'recording') {
      finish.current = submit ? 'submit' : 'apply';
      recorder.stop();
    }
  };
  return {
    active,
    ready,
    refresh: async () => {
      const own = generation.current;
      const current = await refresh();
      return own === generation.current ? current : undefined;
    },
    state,
    capture,
    seconds,
    levels,
    recording: capture.phase === 'recording',
    submitting: finish.current === 'submit',
    preparing: capture.phase === 'requesting',
    error: error || (capture.phase === 'failed' ? recordingError(capture.error) : state.error),
    canRecord: supportsAudioRecording(),
    canRetry: audio.current !== undefined && capture.phase !== 'failed',
    start,
    stop,
    cancel,
    retry: () => retryTranscription(flow, audio, finish, language),
  };
}

async function retryTranscription(
  flow: ReturnType<typeof createTranscriptionFlow>,
  audio: { current: Blob | undefined },
  finish: { current: 'apply' | 'submit' },
  language: string,
) {
  const input = audio.current;
  if (!input) {
    return;
  }
  finish.current = 'apply';
  await flow.start(async () => ({ ...(await audioInput(input)), language }), {
    finish: () => 'apply',
  });
}
