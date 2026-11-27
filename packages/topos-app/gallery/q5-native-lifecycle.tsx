import { useEffect, useRef, useState } from 'react';
import { Alert, Button, List, Select, Space, Tag } from 'antd';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { PrivacyScreen } from '@/features/preferences/ui/PrivacyScreen.js';
import mark from '@/assets/meyli/logos/meyli-mark-black.svg';
import type { NativePreviewProps } from './q5-native-shell.js';
import styles from './q5-native-preview.module.css';
function LeaveDetails(props: NativePreviewProps & { running: boolean }) {
  if (props.state === 'loading') {
    return <p role="status">正在检查窗口与后台任务…</p>;
  }
  if (props.state === 'empty') {
    return <Alert type="success" title="没有未保存内容或运行中的任务。" />;
  }
  let message = '“梳理接口变更”有尚未发送的草稿。仍要离开将丢弃这些内容。';
  if (props.state === 'disconnected') {
    message = '窗口连接暂时中断。请等待恢复后重新检查。';
  }
  if (props.running) {
    message = '后台工作尚未完成。可隐藏应用，任务将继续运行。';
  }
  return (
    <>
      <p>{message}</p>
      {props.running ? (
        <List
          size="small"
          dataSource={['梳理接口变更 · 运行中']}
          renderItem={(item) => <List.Item>{item}</List.Item>}
        />
      ) : null}
    </>
  );
}
export function LeaveDialog(props: NativePreviewProps & { running: boolean; restart: boolean }) {
  const [open, setOpen] = useState(true);
  const [result, setResult] = useState('');
  const blocked = props.running || props.state === 'disconnected';
  const titles = { running: '仍有任务正在运行', restart: '重启前检查', leave: '离开当前内容？' };
  let title = titles.leave;
  if (props.restart) {
    title = titles.restart;
  }
  if (props.running) {
    title = titles.running;
  }
  return (
    <>
      <AppModal
        getContainer={false}
        open={open}
        title={title}
        onCancel={() => setOpen(false)}
        mask={{ closable: false }}
        footer={
          <Space wrap>
            <Button autoFocus onClick={() => setOpen(false)}>
              返回编辑
            </Button>
            {blocked ? (
              <Button
                type="primary"
                onClick={() => {
                  setResult('已在本次预览中隐藏到后台，任务继续运行。');
                  setOpen(false);
                }}
              >
                隐藏到后台
              </Button>
            ) : (
              <Button
                danger
                disabled={props.state === 'loading' || props.state === 'error'}
                onClick={() => {
                  setResult('已确认放弃本次预览草稿。');
                  setOpen(false);
                }}
              >
                {props.state === 'empty' ? '继续' : '仍要'}
                {props.restart ? '重启' : '离开'}
              </Button>
            )}
          </Space>
        }
      >
        <LeaveDetails {...props} />
        {props.state === 'error' ? (
          <Alert
            type="error"
            title="检查未完成，草稿已保留。"
            action={<Button onClick={() => props.onState('ready')}>重新检查</Button>}
          />
        ) : null}
      </AppModal>
      {!open ? (
        <div className={styles.returnNotice ?? ''}>
          <Alert
            type="info"
            title={result || '已返回编辑，草稿保持不变。'}
            action={<Button onClick={() => setOpen(true)}>重新检查</Button>}
          />
        </div>
      ) : null}
    </>
  );
}
export function PrivacyCover(props: NativePreviewProps) {
  const [covered, setCovered] = useState(true);
  const canResume = props.state === 'ready' || props.state === 'empty';
  const screen = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const shell = document.querySelector<HTMLElement>('[data-shell]');
    const previous = shell?.inert ?? false;
    if (covered) {
      if (shell) {
        shell.inert = true;
      }
      screen.current?.querySelector<HTMLButtonElement>('button')?.focus();
    }
    return () => {
      if (shell) {
        shell.inert = previous;
      }
    };
  }, [covered]);
  return covered ? (
    <PrivacyScreen
      ref={screen}
      style={{ position: 'absolute' }}
      role="dialog"
      aria-modal="true"
      aria-label="工作内容已隐藏"
      tabIndex={0}
      onKeyDown={(event) => {
        if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) {
          event.preventDefault();
          event.stopPropagation();
          if (canResume) {
            setCovered(false);
          }
        }
      }}
    >
      <img src={mark} className={styles.privacyMark ?? ''} alt="" width={48} height={48} />
      <h1>工作内容已隐藏</h1>
      <p>
        {props.state === 'disconnected'
          ? '正在等待连接恢复，内容继续保持隐藏。'
          : '后台任务继续运行。按任意非修饰键或选择“返回应用”以恢复。'}
      </p>
      <Button
        onClick={() => {
          if (canResume) {
            setCovered(false);
          } else {
            props.onState('ready');
          }
        }}
      >
        {canResume ? '返回应用' : '重新确认'}
      </Button>
    </PrivacyScreen>
  ) : (
    <div className={styles.returnNotice ?? ''}>
      <Button onClick={() => setCovered(true)}>再次隐藏内容</Button>
    </div>
  );
}
export function PrivacySettings() {
  return (
    <SettingsGroup title="离开电脑时隐藏内容" description="仅遮挡应用内容，不改变系统安全设置。">
      <SettingsRow title="无人操作后自动隐藏">
        <Select
          aria-label="无人操作时间"
          defaultValue={5}
          options={[
            { value: 0, label: '不自动隐藏' },
            { value: 1, label: '1 分钟' },
            { value: 5, label: '5 分钟' },
            { value: 15, label: '15 分钟' },
          ]}
        />
      </SettingsRow>
      <SettingsRow title="隐藏范围" description="覆盖主窗口、任务浮窗及内容窗口。">
        <Tag>全部应用窗口</Tag>
      </SettingsRow>
    </SettingsGroup>
  );
}
