import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { createTranscriptionFlow } from './transcription-flow.js';
import type { createAudioRecorder } from './audio-recorder.js';

export type FinishIntent = 'apply' | 'submit';

/** 本次转写完成后插入草稿还是插入并发送；转写返回时才读取，`submitting` 供界面显示。 */
export function useFinishIntent() {
  const intent = useRef<FinishIntent>('apply');
  const [submitting, setSubmitting] = useState(false);
  const setIntent = useCallback((next: FinishIntent) => {
    intent.current = next;
    setSubmitting(next === 'submit');
  }, []);
  return { intent, submitting, setIntent };
}

/** 插入成功即收起；失败或待复制时撤销发送意图，重试不会再发送。 */
export function useVoiceCompletion(
  phase: string,
  audio: RefObject<Blob | undefined>,
  setIntent: (next: FinishIntent) => void,
  close: () => void,
) {
  useEffect(() => {
    if (phase === 'applied') {
      audio.current = undefined;
      close();
    }
    if (phase === 'failed' || phase === 'review') {
      setIntent('apply');
    }
  }, [phase, audio, setIntent, close]);
}

/** 现读就绪：`source` 是宿主此刻挑中的转写来源，缺席即没有可转写来源。读不到按缺席处理。 */
export async function readVoiceReadiness(
  client: PluginSurfaceClient,
): Promise<{ source?: string; language: string }> {
  try {
    const [status, settings] = (await Promise.all([
      client.callControl('voice-input.readiness'),
      client.callControl('voice-input.settings.read'),
    ])) as [{ transcriptionReady?: boolean; source?: string }, { value: { language: string } }];
    const language = settings.value.language;
    return status.transcriptionReady === true && typeof status.source === 'string'
      ? { source: status.source, language }
      : { language };
  } catch {
    return { language: 'auto' };
  }
}

export function useRecordingClock(started: number | null) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (started === null) {
      return;
    }
    setSeconds(0);
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [started]);
  return seconds;
}

export function useVoiceLifecycle(input: {
  client: PluginSurfaceClient;
  flow: ReturnType<typeof createTranscriptionFlow>;
  recorder: ReturnType<typeof createAudioRecorder>;
  generation: RefObject<number>;
  audio: RefObject<Blob | undefined>;
  cancel: RefObject<() => void>;
}) {
  const { client, flow, recorder, generation, audio, cancel } = input;
  useEffect(() => {
    const epoch = generation;
    const stop = client.onVisibility?.((visible) => {
      if (!visible) {
        cancel.current();
      }
    });
    return () => {
      epoch.current++;
      stop?.();
      flow.dispose();
      recorder.cancel();
      audio.current = undefined;
      void client.call('composer.presentInput', { active: false }).catch(() => undefined);
    };
  }, [client, flow, recorder, generation, audio, cancel]);
}
