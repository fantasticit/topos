import { useEffect, useState, type RefObject } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { createTranscriptionFlow } from './transcription-flow.js';
import type { createAudioRecorder } from './audio-recorder.js';

export function useVoiceCompletion(
  phase: string,
  audio: RefObject<Blob | undefined>,
  close: () => void,
) {
  useEffect(() => {
    if (phase === 'applied') {
      audio.current = undefined;
      close();
    }
  }, [phase, audio, close]);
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
