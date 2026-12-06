import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { createTranscriptionFlow } from './transcription-flow.js';
import type { createAudioRecorder } from './audio-recorder.js';

export function useVoiceCompletion(
  phase: string,
  audio: RefObject<Blob | undefined>,
  finish: RefObject<'apply' | 'submit'>,
  close: () => void,
) {
  useEffect(() => {
    if (phase === 'applied') {
      audio.current = undefined;
      close();
    }
    if (phase === 'failed' || phase === 'review') {
      finish.current = 'apply';
    }
  }, [phase, audio, finish, close]);
}

export function useVoiceReadiness(client: PluginSurfaceClient) {
  const [ready, setReady] = useState<boolean | null>(null);
  const [language, setLanguage] = useState('auto');
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const ticket = ++generation.current;
    setReady(null);
    try {
      const [status, settings] = await Promise.all([
        client.callControl('voice-input.readiness'),
        client.callControl('voice-input.settings.read'),
      ]);
      if (ticket !== generation.current) {
        return undefined;
      }
      const next = {
        ready: (status as { transcriptionReady: boolean }).transcriptionReady,
        language: (settings as { value: { language: string } }).value.language,
      };
      setReady(next.ready);
      setLanguage(next.language);
      return next;
    } catch {
      if (ticket === generation.current) {
        setReady(false);
        return { ready: false, language: 'auto' };
      }
      return undefined;
    }
  }, [client]);
  useEffect(() => {
    void refresh();
    return () => {
      generation.current += 1;
    };
  }, [refresh]);
  return { ready, language, refresh };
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
