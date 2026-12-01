import { useState } from 'react';
import { Alert, Button, InputNumber, Segmented, Select, Space, Switch } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import avatar from '@/assets/meyli/meyli-portrait-256.png';
import { PreviewStatus, type NativePreviewProps } from './q5-native-shell.js';
import styles from './q5-native-preview.module.css';

export function ResourceSettings(props: NativePreviewProps) {
  const [preset, setPreset] = useState('balanced');
  const [concurrency, setConcurrency] = useState<number | null>(4);
  const [priority, setPriority] = useState('low');
  const [threads, setThreads] = useState(true);
  const [saved, setSaved] = useState(false);
  const choices: Record<string, { concurrency: number | null; priority: string; hint: string }> = {
    full: { concurrency: null, priority: 'normal', hint: '使用全部可用资源。' },
    balanced: { concurrency: 4, priority: 'low', hint: '均衡性能与前台响应。' },
    background: { concurrency: 2, priority: 'lowest', hint: '优先保持前台操作流畅。' },
  };
  const applyPreset = (value: string) => {
    setPreset(value);
    setSaved(false);
    setConcurrency(choices[value]!.concurrency);
    setPriority(choices[value]!.priority);
    setThreads(value !== 'full');
  };
  if (props.state !== 'ready') {
    return <PreviewStatus {...props} />;
  }
  return (
    <>
      <SettingsGroup
        title="执行资源"
        description="调整新启动命令的资源占用。正在运行的命令保持原有设置。"
      >
        <SettingsRow title="资源预设" description={choices[preset]?.hint ?? '当前为自定义设置。'}>
          <Segmented
            value={preset}
            options={[
              { label: '全速', value: 'full' },
              { label: '均衡', value: 'balanced' },
              { label: '后台', value: 'background' },
            ]}
            onChange={applyPreset}
          />
        </SettingsRow>
        <SettingsRow title="命令并发上限" description="留空表示不限制，最多可设置为 64。">
          <InputNumber
            aria-label="命令并发上限"
            min={1}
            max={64}
            value={concurrency}
            placeholder="不限制"
            onChange={(value) => {
              setConcurrency(value);
              setPreset('custom');
              setSaved(false);
            }}
          />
        </SettingsRow>
        <SettingsRow title="进程优先级" description="仅影响此后启动的受控命令。">
          <Select
            aria-label="进程优先级"
            value={priority}
            onChange={(value) => {
              setPriority(value);
              setPreset('custom');
              setSaved(false);
            }}
            options={[
              { value: 'normal', label: '普通' },
              { value: 'low', label: '较低' },
              { value: 'lowest', label: '最低' },
            ]}
          />
        </SettingsRow>
        <SettingsRow title="限制工具链线程" description="为支持线程限制的构建工具保留前台资源。">
          <Switch
            aria-label="限制工具链线程"
            checked={threads}
            onChange={(value) => {
              setThreads(value);
              setPreset('custom');
              setSaved(false);
            }}
          />
        </SettingsRow>
      </SettingsGroup>
      <div className={styles.actions ?? ''}>
        <Button type="primary" onClick={() => setSaved(true)}>
          保存更改
        </Button>
        {saved ? <span role="status">已更新本次预览</span> : null}
      </div>
    </>
  );
}
export function DockAppearance(props: NativePreviewProps) {
  return (
    <>
      <SettingsGroup title="应用图标">
        <SettingsRow title="Dock 图标" description="选择应用在 Dock 中显示的图标。">
          <Space direction="vertical" align="end">
            <Button className={styles.iconChoice ?? ''} aria-label="默认图标，已选择">
              <img src={avatar} alt="" width={44} height={44} />
            </Button>
            <span>默认 · 已选择</span>
          </Space>
        </SettingsRow>
      </SettingsGroup>
      <Alert
        type="info"
        showIcon
        title={
          props.state === 'error'
            ? '图标应用未完成，请恢复默认后重试。'
            : '当前仅提供随包默认图标。其他授权图标尚未提供。'
        }
        action={
          <Button
            size="small"
            disabled={props.state === 'loading'}
            onClick={() => props.onState('ready')}
          >
            恢复默认
          </Button>
        }
      />
      {props.state === 'loading' || props.state === 'disconnected' ? (
        <PreviewStatus {...props} />
      ) : null}
    </>
  );
}
export function NotificationSettings(props: NativePreviewProps) {
  if (props.state !== 'ready') {
    return <PreviewStatus {...props} />;
  }
  return (
    <>
      <SettingsGroup title="通知">
        <SettingsRow
          title="系统通知"
          description="任务完成、失败或需要处理时提醒。系统通知只返回原任务。"
        >
          <Switch aria-label="系统通知" defaultChecked />
        </SettingsRow>
        <SettingsRow title="提示声音" description="同一事项只播放一次提示。">
          <Switch aria-label="提示声音" defaultChecked />
        </SettingsRow>
        <SettingsRow title="通知权限" description="本机通知已允许。">
          <Button onClick={() => props.onState('disconnected')}>管理权限</Button>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="应用行为">
        <SettingsRow
          title="菜单栏摘要"
          description="在 macOS 菜单栏或 Windows 托盘查看本机任务与今日用量。"
        >
          <Switch aria-label="菜单栏摘要" defaultChecked />
        </SettingsRow>
        <SettingsRow title="切回时防误触" description="首次点击仅激活窗口。更改后需安全重启。">
          <Switch aria-label="切回时防误触" defaultChecked />
        </SettingsRow>
      </SettingsGroup>
      <Alert
        type="info"
        showIcon
        title="浮窗成功显示同一事项后，可减少重复通知；错误仍保留系统提醒出口。"
      />
    </>
  );
}
export function TaskWindowSettings(props: NativePreviewProps) {
  return (
    <>
      <SettingsGroup title="显示">
        <SettingsRow title="显示任务状态浮窗" description="集中查看运行、待确认与完成状态。">
          <Switch aria-label="显示任务状态浮窗" defaultChecked />
        </SettingsRow>
        <SettingsRow title="位置">
          <Select
            aria-label="浮窗位置"
            defaultValue="top"
            options={[
              { value: 'top', label: '屏幕顶部' },
              { value: 'bottom-right', label: '右下角' },
            ]}
          />
        </SettingsRow>
        <SettingsRow title="显示器">
          <Select
            aria-label="浮窗显示器"
            defaultValue="main"
            options={[{ value: 'main', label: '主显示器' }]}
          />
        </SettingsRow>
      </SettingsGroup>
      <PreviewStatus {...props} />
    </>
  );
}
