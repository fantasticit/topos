import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Button, Checkbox, Input, Upload } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { randomSurfaceId } from '@topos/plugin-ui-api';
import { createTranscriptionFlow } from './transcription-flow.js';
import { createAudioRecorder, supportsAudioRecording } from './audio-recorder.js';
import { audioInput, recordingError } from './audio-input.js';
import type { VoiceSettings } from '../settings.js';
import { VoiceInputStatus, voiceInputTitle } from './VoiceInputStatus.js';
import './voice-input.css';

export function VoiceTranscription({ client }: { client: PluginSurfaceClient }) {
  const flow = useMemo(() => createTranscriptionFlow(client, randomSurfaceId), [client]);
  const recorder = useMemo(() => createAudioRecorder(), []);
  const state = useSyncExternalStore(flow.subscribe, flow.read);
  const capture = useSyncExternalStore(recorder.subscribe, recorder.read);
  const audio = useRef<Blob | undefined>(undefined);
  const root = useRef<HTMLElement>(null);
  const [ready, setReady] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [language, setLanguage] = useState('auto');
  const [consent, setConsent] = useState(false);
  const [text, setText] = useState('');
  const [applying, setApplying] = useState(false);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    let active = true;
    void Promise.all([
      client.callControl('voice-input.readiness'),
      client.callControl('voice-input.settings.read'),
    ])
      .then(([status, settings]) => {
        if (active) {
          setReady((status as { transcriptionReady: boolean }).transcriptionReady);
          setLanguage((settings as { value: VoiceSettings }).value.language);
        }
      })
      .catch(() => {
        if (active) {
          setReady(false);
          setError('连接状态读取失败，请关闭后重试。');
        }
      });
    return () => {
      active = false;
      flow.dispose();
      recorder.cancel();
      audio.current = undefined;
    };
  }, [client, flow, recorder]);
  useEffect(() => {
    setText(state.text);
  }, [state.text]);
  useEffect(
    () =>
      client.onVisibility?.((visible) => {
        if (!visible && (flow.read().phase !== 'idle' || recorder.read().phase !== 'idle')) {
          void flow.cancel();
          recorder.cancel();
          audio.current = undefined;
        }
      }),
    [client, flow, recorder],
  );
  useEffect(() => {
    if (capture.startedAt === null) {
      return undefined;
    }
    const start = capture.startedAt;
    setSeconds(0);
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [capture.startedAt]);
  useEffect(() => {
    const element = root.current;
    if (!element) {
      return undefined;
    }
    const report = () => {
      void client.report({ height: Math.ceil(element.scrollHeight) }).catch(() => undefined);
    };
    report();
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [client]);
  const recording = ['requesting', 'recording', 'stopping'].includes(capture.phase);
  const busy = state.phase === 'transcribing';
  const canRecord = supportsAudioRecording();
  const cancel = () => {
    void flow.cancel();
    recorder.cancel();
    audio.current = undefined;
  };
  const start = (record: boolean) => {
    setError('');
    if (record) {
      audio.current = undefined;
    } else {
      recorder.cancel();
    }
    void flow.start(async () => {
      const blob = record ? await recorder.record() : audio.current;
      if (!blob) {
        throw new Error('VOICE_AUDIO_EMPTY');
      }
      audio.current = blob;
      return { ...(await audioInput(blob)), language };
    });
  };
  const title = voiceInputTitle(capture.phase, busy, state.phase);
  const captureError = capture.phase === 'failed' ? recordingError(capture.error) : '';
  return (
    <section ref={root} className="voice-input-settings voice-input-popover" aria-busy={busy}>
      <h2>{title}</h2>
      <VoiceInputStatus
        error={error || captureError || state.error}
        ready={ready}
        capture={capture}
        seconds={seconds}
        busy={busy}
        recording={recording}
        canRecord={canRecord}
      />
      {!busy && state.phase !== 'review' ? (
        <>
          <p>说出任务内容，转写后可编辑。音频不会自动发送为任务。</p>
          <Checkbox checked={consent} onChange={(event) => setConsent(event.target.checked)}>
            允许将本次音频发送至已配置的转写服务
          </Checkbox>
        </>
      ) : null}
      {state.phase === 'review' ? (
        <>
          <p>检查并编辑内容，再填入任务输入框。</p>
          <Input.TextArea
            aria-label="转写文字"
            value={text}
            maxLength={32000}
            autoSize={{ minRows: 4, maxRows: 10 }}
            onChange={(event) => setText(event.target.value)}
          />
        </>
      ) : null}
      <div className="voice-input-toolbar">
        {!busy ? (
          <Button
            type={state.phase === 'review' ? 'default' : 'primary'}
            disabled={!ready || !consent || !canRecord || applying}
            onClick={() => start(true)}
          >
            {state.phase === 'review' ? '重新录音' : '开始录音'}
          </Button>
        ) : null}
        {capture.phase === 'recording' ? (
          <Button type="primary" onClick={() => recorder.stop()}>
            停止并转写
          </Button>
        ) : null}
        {busy ? <Button onClick={cancel}>取消{recording ? '录音' : '转写'}</Button> : null}
        {!busy && state.phase !== 'review' ? (
          <Upload
            accept="audio/wav,audio/mpeg,audio/mp4,audio/webm,audio/ogg"
            showUploadList={false}
            disabled={!ready || !consent || applying}
            beforeUpload={(file) => {
              audio.current = file;
              start(false);
              return false;
            }}
          >
            <Button disabled={!ready || !consent || applying}>选择音频文件</Button>
          </Upload>
        ) : null}
        {state.phase === 'failed' && audio.current && !captureError ? (
          <Button disabled={!ready || applying} onClick={() => start(false)}>
            重试转写
          </Button>
        ) : null}
        {state.phase === 'review' ? (
          <Button
            type="primary"
            loading={applying}
            disabled={!text.trim()}
            onClick={async () => {
              if (applying) {
                return;
              }
              setApplying(true);
              try {
                await flow.apply(text);
                if (flow.read().phase === 'applied') {
                  audio.current = undefined;
                  await client.call('surface.dismiss').catch(() => undefined);
                }
              } finally {
                setApplying(false);
              }
            }}
          >
            填入任务输入框
          </Button>
        ) : null}
      </div>
      {state.phase === 'applied' ? <p role="status">已填入任务输入框。请审阅后点击发送。</p> : null}
      {state.phase === 'cancelled' ? <p role="status">已取消，未填入文字。</p> : null}
    </section>
  );
}
