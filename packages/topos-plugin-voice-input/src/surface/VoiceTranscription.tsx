import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Button, Checkbox, Input, Upload } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { randomSurfaceId } from '@topos/plugin-ui-api';
import { createTranscriptionFlow } from './transcription-flow.js';
import type { VoiceSettings } from '../settings.js';

function audioFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (
      file.size === 0 ||
      file.size > 16 * 1024 * 1024 ||
      !['audio/wav', 'audio/webm', 'audio/mpeg', 'audio/mp4', 'audio/ogg'].includes(file.type)
    ) {
      reject(new Error('INVALID_AUDIO'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('READ_FAILED'));
    reader.readAsDataURL(file);
  });
}

export function VoiceTranscription({ client }: { client: PluginSurfaceClient }) {
  const flow = useMemo(() => createTranscriptionFlow(client, randomSurfaceId), [client]);
  const state = useSyncExternalStore(flow.subscribe, flow.read);
  const [file, setFile] = useState<File>();
  const [ready, setReady] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [language, setLanguage] = useState('auto');
  const [consent, setConsent] = useState(false);
  const [text, setText] = useState('');
  const [applying, setApplying] = useState(false);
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
    };
  }, [client, flow]);
  useEffect(() => {
    setText(state.text);
  }, [state.text]);
  let connectionLabel = '正在读取连接状态…';
  if (ready === true) {
    connectionLabel = '转写模型已连接';
  }
  if (ready === false) {
    connectionLabel = '转写模型未连接，请在插件配置中指派语音转写模型。';
  }
  const busy = state.phase === 'transcribing';
  const notices: Partial<Record<typeof state.phase, string>> = {
    transcribing: '正在转写…',
    applied: '已插入草稿，尚未发送。',
    cancelled: '已取消，未插入文字。',
  };
  return (
    <section className="voice-input-settings voice-input-popover">
      <p role="status">本机录音未连接。可选择音频文件，转写后审阅并插入当前草稿。</p>
      <p>{connectionLabel}</p>
      {(error || state.error) && <p role="alert">{error || state.error}</p>}
      <Upload
        accept="audio/wav,audio/mpeg,audio/mp4,audio/webm,audio/ogg"
        showUploadList={false}
        disabled={busy || applying}
        beforeUpload={(next) => {
          void flow.cancel();
          setFile(next);
          setConsent(false);
          return false;
        }}
      >
        <Button disabled={busy || applying}>选择音频</Button>
      </Upload>
      {file && <span>{file.name}</span>}
      <Checkbox
        checked={consent}
        disabled={busy}
        onChange={(event) => setConsent(event.target.checked)}
      >
        允许将所选音频发送至已配置的转写服务
      </Checkbox>
      {state.phase === 'review' && (
        <Input.TextArea
          aria-label="转写文字"
          value={text}
          maxLength={32000}
          autoSize={{ minRows: 4, maxRows: 10 }}
          onChange={(event) => setText(event.target.value)}
        />
      )}
      <div className="voice-input-toolbar">
        <Button
          disabled={!file || !ready || !consent || busy || applying}
          onClick={() => {
            if (file) {
              void flow.start(async () => ({
                audioBase64: await audioFile(file),
                mediaType: file.type,
                language,
              }));
            }
          }}
        >
          开始转写
        </Button>
        <Button disabled={applying} onClick={() => void flow.cancel()}>
          取消
        </Button>
        <Button
          type="primary"
          loading={applying}
          disabled={state.phase !== 'review' || !text.trim()}
          onClick={async () => {
            if (applying) {
              return;
            }
            setApplying(true);
            try {
              await flow.apply(text);
            } finally {
              setApplying(false);
            }
          }}
        >
          插入草稿
        </Button>
      </div>
      <p role="status">{notices[state.phase] ?? '结果仅在确认后回填，不会自动发送。'}</p>
    </section>
  );
}
