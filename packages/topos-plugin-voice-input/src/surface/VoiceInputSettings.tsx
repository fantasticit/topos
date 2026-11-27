import { useCallback, useEffect, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { ActionButton, SelectField, SettingsGroup, SettingsRow, Switch } from '@topos/ui/v6.js';
import type { VoiceSettings } from '../settings.js';
import './voice-input.css';

export function VoiceInputSettings(props: { client: PluginSurfaceClient }) {
  const [settings, setSettings] = useState<VoiceSettings | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    setError('');
    try {
      const [value, readiness] = await Promise.all([
        props.client.callControl('voice-input.settings.read'),
        props.client.callControl('voice-input.readiness'),
      ]);
      setSettings((value as { value: VoiceSettings }).value);
      setReason((readiness as { needsConfig: string }).needsConfig);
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
      <p role="status">{reason}</p>
      <SettingsGroup title="输入" id="input">
        <SettingsRow
          title="语音输入"
          description="转写引擎就绪后才能开始录音。当前不会请求麦克风或上传音频。"
        >
          <Switch aria-label="语音输入" checked={false} disabled />
        </SettingsRow>
        <SettingsRow
          title="转写模型"
          description="当前没有可用的转写引擎，配置普通对话模型不会使此项就绪。"
        >
          <ActionButton disabled>尚未连接</ActionButton>
        </SettingsRow>
        <SettingsRow title="识别语言" description="保存语言偏好；在转写引擎接入后使用。">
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
      </SettingsGroup>
      <SettingsGroup title="快捷操作" id="shortcuts">
        <SettingsRow title="语音快捷键" description="转写不可用时不占用快捷键，也不在后台录音。">
          <span>未启用</span>
        </SettingsRow>
      </SettingsGroup>
    </main>
  );
}
