import { Button, ConfigProvider, Input, InputNumber, Space, Spin, theme } from 'antd';
import { useEffect, useRef, useState } from 'react';
import type { GoalState } from '../types.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import './goal-panel.css';
type Client = Pick<PluginSurfaceClient, 'call' | 'callControl' | 'report'>;
const labels: Record<string, string> = {
  active: '进行中',
  paused: '已暂停',
  completed: '已完成',
  blocked: '等待处理',
  'limit-reached': '已达到上限',
  cleared: '已取消',
};

/** 状态取服务端；启停只调用本插件控制面，不把普通输入隐式改成持续执行。 */
export function GoalPanel(props: {
  client: Client;
  refValue: { workspaceId: string; sessionId: string };
  scheme: 'light' | 'dark';
}) {
  const element = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState<GoalState | null>();
  const [editing, setEditing] = useState(false);
  const [objective, setObjective] = useState('');
  const [turns, setTurns] = useState<number | null>(null);
  const [tokens, setTokens] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const report = () => {
      if (element.current) {
        void props.client.report({ height: Math.ceil(element.current.scrollHeight) });
      }
    };
    report();
    if (!element.current || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(report);
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [props.client]);
  const apply = (state: GoalState | null) => {
    setValue(state);
    setObjective(state?.objective ?? '');
    setTurns(state?.maxTurns ?? null);
    setTokens(state?.maxTokens ?? null);
  };
  // 目标可能在后台完成；只在可见文档中轮询，不靠一次读取永久显示旧状态。
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (!document.hidden) {
        try {
          const state = (await props.client.callControl('goal.read', {
            ...props.refValue,
          })) as GoalState | null;
          if (active) {
            setValue((previous) =>
              previous && state && previous.revision > state.revision ? previous : state,
            );
          }
        } catch {
          if (active) {
            setError('未能读取当前目标，请重试。');
          }
        }
      }
      if (active) {
        timer = setTimeout(() => void poll(), 2000);
      }
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [props.client, props.refValue.workspaceId, props.refValue.sessionId]);
  const run = async (method: string) => {
    setBusy(true);
    setError('');
    try {
      const state = (await props.client.callControl(method, {
        ...props.refValue,
        expectedRevision: value?.revision ?? 0,
        ...(method === 'goal.set'
          ? {
              value: {
                objective,
                maxTurns: turns,
                maxTokens: tokens,
                expectedRevision: value?.revision ?? 0,
                sandboxMode: 'read-only',
              },
            }
          : {}),
      })) as GoalState | null;
      apply(state);
      setEditing(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '目标操作失败，请重新读取后重试。');
    } finally {
      setBusy(false);
    }
  };
  const present = value != null && value.status !== 'cleared';
  return (
    <ConfigProvider
      theme={{
        algorithm: props.scheme === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm,
        token: {
          colorPrimary: getComputedStyle(document.body).color,
          colorInfo: getComputedStyle(document.body).color,
        },
      }}
      button={{ autoInsertSpace: false }}
    >
      <div className="goal-panel" ref={element}>
        {error ? (
          <p role="alert">
            {error}
            <Button size="small" onClick={() => void run('goal.read')}>
              重试
            </Button>
          </p>
        ) : null}
        {value === undefined && !error ? <Spin size="small" /> : null}
        {present ? (
          <div className="goal-summary">
            <span className="goal-objective" title={value.objective}>
              {value.objective}
            </span>
            <span role="status">{labels[value.status]}</span>
            <Space size={4} wrap>
              {value.status === 'active' ? (
                <Button size="small" disabled={busy} onClick={() => void run('goal.pause')}>
                  暂停
                </Button>
              ) : null}
              {['paused', 'blocked', 'limit-reached'].includes(value.status) ? (
                <Button size="small" disabled={busy} onClick={() => void run('goal.resume')}>
                  继续
                </Button>
              ) : null}
              {value.status !== 'completed' ? (
                <Button size="small" disabled={busy} onClick={() => void run('goal.complete')}>
                  完成
                </Button>
              ) : null}
              <Button size="small" disabled={busy} onClick={() => void run('goal.clear')}>
                取消
              </Button>
              {value.status !== 'active' ? (
                <Button
                  size="small"
                  disabled={busy}
                  onClick={() => {
                    apply(value);
                    setEditing(!editing);
                  }}
                >
                  调整目标
                </Button>
              ) : null}
            </Space>
          </div>
        ) : null}
        {!present && !editing && value !== undefined ? (
          <Button
            type="text"
            size="small"
            title="围绕一个目标持续推进，直到完成或暂停。"
            onClick={() => {
              apply(value ?? null);
              setEditing(true);
            }}
          >
            设为持续目标
          </Button>
        ) : null}
        {editing ? (
          <div className="goal-form">
            <p className="goal-notice">围绕一个目标持续推进，直到完成或暂停。</p>
            <label htmlFor="goal-objective">目标</label>
            <Input.TextArea
              autoFocus
              id="goal-objective"
              aria-label="持续目标"
              value={objective}
              onChange={(event) => setObjective(event.target.value)}
              rows={2}
              maxLength={8000}
              disabled={busy}
            />
            <Space wrap>
              <label>
                轮数上限
                <InputNumber
                  aria-label="轮数上限"
                  min={1}
                  value={turns}
                  onChange={setTurns}
                  placeholder="不单独限制"
                  disabled={busy}
                />
              </label>
              <label>
                Token 上限
                <InputNumber
                  aria-label="Token 上限"
                  min={1}
                  value={tokens}
                  onChange={setTokens}
                  placeholder="不单独限制"
                  disabled={busy}
                />
              </label>
            </Space>
            <p className="goal-notice">
              普通输入与待确认事项优先；达到上限或应用重启后暂停。新目标使用只读权限。
            </p>
            <Space>
              <Button
                type="primary"
                loading={busy}
                disabled={!objective.trim() || value === undefined}
                onClick={() => void run('goal.set')}
              >
                保存并开始
              </Button>
              <Button disabled={busy} onClick={() => setEditing(false)}>
                返回
              </Button>
            </Space>
          </div>
        ) : null}
      </div>
    </ConfigProvider>
  );
}
