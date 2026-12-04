import { useCallback, useEffect, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { ActionButton, SelectField, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import type { VoiceSettings } from '../settings.js';
import './voice-input.css';
import { supportsAudioRecording } from './audio-recorder.js';
import { VoiceLibrarySettings } from './VoiceLibrarySettings.js';

export function VoiceInputSettings(props: { client: PluginSurfaceClient }) {
  const [settings, setSettings] = useState<VoiceSettings | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [library, setLibrary] = useState(false);
  const [transcriptionReady, setTranscriptionReady] = useState(false);
  const refresh = useCallback(async () => {
    setError('');
    try {
      const [value, readiness] = await Promise.all([
        props.client.callControl('voice-input.settings.read'),
        props.client.callControl('voice-input.readiness'),
      ]);
      setSettings((value as { value: VoiceSettings }).value);
      setReason((readiness as { needsConfig?: string }).needsConfig ?? '');
      setTranscriptionReady((readiness as { transcriptionReady: boolean }).transcriptionReady);
    } catch {
      setError('语音输入设置暂时无法读取。请检查连接后重试。');
    }
  }, [props.client]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const saveLanguage = async (language: string) => {
    setBusy(true);
    setError('');
    try {
      await props.client.callControl('voice-input.settings.save', {
        expectedRevision: settings?.revision,
        patch: { language },
      });
      await refresh();
    } catch {
      setError('识别语言未保存。请重新读取设置后重试。');
    } finally {
      setBusy(false);
    }
  };
  if (library) {
    return <VoiceLibrarySettings client={props.client} onBack={() => setLibrary(false)} />;
  }
  if (!settings) {
    return (
      <div role="status">
        {error || '正在读取语音输入设置…'}
        {error ? <ActionButton onClick={() => void refresh()}>重试</ActionButton> : null}
      </div>
    );
  }
  return (
    <main className="voice-input-settings">
      {error ? (
        <div role="alert">
          {error}
          <ActionButton onClick={() => void refresh()}>重试</ActionButton>
        </div>
      ) : null}
      {reason ? (
        <p className="voice-input-notice" role="status">
          {reason}
        </p>
      ) : null}
      <SettingsGroup title="服务来源" id="source">
        <SettingsRow
          title="转写模型"
          description="在插件配置中指派语音转写模型，音频仅在逐次确认后发送。"
        >
          <span>{transcriptionReady ? '已连接' : '未连接'}</span>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="基础" id="input">
        <SettingsRow title="识别语言" description="用于录音与音频文件的转写。">
          <SelectField
            label="识别语言"
            value={settings.language}
            disabled={busy}
            onChange={(event) => void saveLanguage(event.target.value)}
          >
            <option value="auto">自动识别</option>
            <option value="zh-CN">简体中文</option>
            <option value="en">英语</option>
          </SelectField>
        </SettingsRow>
        <SettingsRow
          title="麦克风"
          description="首次录音时由系统请求麦克风授权；关闭语音浮层后停止录音。"
        >
          <span>{supportsAudioRecording() ? '可申请录音' : '当前环境不支持'}</span>
        </SettingsRow>
        <SettingsRow
          title="语音快捷键"
          description="本阶段从任务输入框的语音入口操作，不占用全局快捷键。"
        >
          <span>未启用</span>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="本机数据" id="library">
        <SettingsRow
          title="词典与转写历史"
          description="历史默认不保存，开启后仅保存文字，不保存音频。"
        >
          <ActionButton onClick={() => setLibrary(true)}>管理</ActionButton>
        </SettingsRow>
      </SettingsGroup>
    </main>
  );
}
