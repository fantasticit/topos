import { useEffect, useState } from 'react';
import { Button } from 'antd';
import { usePreferenceResource } from '@/features/preferences/application/index.js';
import type { NativeCall } from '../model/native-port.js';
import { NativeEmpty, NativeState } from './NativeState.js';
import styles from './native-desktop.module.css';
import { runWindowControl } from '@/platform/desktop/window-controls.js';

interface Summary {
  covered: boolean;
  taskCoverage: string[] | null;
  tasks: { workspaceId: string; sessionId: string; title?: string; state: string }[];
  usage: {
    state: string;
    tokens: {
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
    } | null;
  };
}
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
export function MenuSummary(props: {
  call: NativeCall;
  onOpen: (workspaceId: string, sessionId: string) => void;
}) {
  const [active, setActive] = useState(true);
  const resource = usePreferenceResource<Summary>(props.call, 'desktop.summary.read', { timeZone });
  const refresh = resource.refresh;
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) {
        event.preventDefault();
        void runWindowControl(window, 'close');
      }
    };
    const focus = () => {
      setActive(true);
      void refresh();
    };
    const blur = () => setActive(false);
    const visibility = () => setActive(!document.hidden);
    window.addEventListener('focus', focus);
    window.addEventListener('keydown', close);
    window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('focus', focus);
      window.removeEventListener('keydown', close);
      window.removeEventListener('blur', blur);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [refresh]);
  useEffect(() => {
    if (!active) {
      return;
    }
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [refresh, active]);
  const summary = resource.value;
  const tokens = summary?.usage.tokens;
  return (
    <section className={styles.panel} aria-label="菜单栏摘要">
      <header className={styles.header}>
        <strong>梅莉</strong>
        <Button size="small" aria-label="刷新" onClick={() => void refresh()}>
          刷新
        </Button>
      </header>
      <NativeState {...resource} retry={refresh} />
      {summary?.covered ? (
        <NativeEmpty description="工作内容已隐藏，请返回应用恢复。" />
      ) : (
        <>
          <strong>今日用量</strong>
          <div>
            {tokens
              ? `${(tokens.inputTokens + tokens.outputTokens + tokens.cacheReadTokens + tokens.cacheWriteTokens).toLocaleString()} Token`
              : '暂无已结算用量'}
          </div>
          {summary?.usage.state === 'partial' ? (
            <p role="status">部分记录未结算或无法读取，用量可能不完整。</p>
          ) : null}
          {summary?.usage.state === 'unavailable' ? (
            <p role="status">用量暂不可读取，请重试。</p>
          ) : null}
          <strong>任务状态</strong>
          {summary?.tasks.length === 0 ? <NativeEmpty description="当前没有任务状态。" /> : null}
          {summary?.tasks.map((task) => (
            <Button
              key={`${task.workspaceId}:${task.sessionId}`}
              block
              onClick={() => props.onOpen(task.workspaceId, task.sessionId)}
            >
              {task.title ?? '未命名任务'} · {statusLabel(task.state)}
            </Button>
          ))}
          {summary?.taskCoverage === null || summary?.taskCoverage.length ? (
            <p role="status">部分工作区暂不可读取。</p>
          ) : null}
        </>
      )}
      <p className={styles.note}>云服务未连接。本摘要仅使用本机记录。</p>
    </section>
  );
}
function statusLabel(state: string) {
  const labels: Record<string, string> = {
    running: '运行中',
    'needs-input': '待确认',
    completed: '已完成',
    error: '需要处理',
    interrupted: '已中断',
    idle: '待开始',
  };
  return labels[state] ?? '状态待确认';
}
