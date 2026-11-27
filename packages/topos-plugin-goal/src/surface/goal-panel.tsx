import { Button, ConfigProvider, Input, InputNumber, Space, Spin, theme } from 'antd';
import { useEffect, useRef, useState } from 'react';
import type { GoalState } from '../types.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import './goal-panel.css';
type Client = Pick<PluginSurfaceClient, 'call' | 'callControl' | 'report'>;
export function GoalPanel(props: {
  client: Client;
  refValue: { workspaceId: string; sessionId: string };
  scheme: 'light' | 'dark';
}) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!element.current || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      if (element.current) {
        void props.client.report({ height: Math.ceil(element.current.scrollHeight) });
      }
    });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [props.client]);
  const [value, setValue] = useState<GoalState | null>();
  const [objective, setObjective] = useState('');
  const [turns, setTurns] = useState<number | null>(null);
  const [tokens, setTokens] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = async () => {
    const state = (await props.client.callControl('goal.read', {
      ...props.refValue,
    })) as GoalState | null;
    setValue(state);
    setObjective(state?.objective ?? '');
    setTurns(state?.maxTurns ?? null);
    setTokens(state?.maxTokens ?? null);
  };
  useEffect(() => {
    let active = true;
    void props.client.callControl('goal.read', { ...props.refValue }).then(
      (raw) => {
        if (active) {
          const state = raw as GoalState | null;
          setValue(state);
          setObjective(state?.objective ?? '');
          setTurns(state?.maxTurns ?? null);
          setTokens(state?.maxTokens ?? null);
        }
      },
      () => {
        if (active) {
          setError('未能读取当前目标，请重试。');
        }
      },
    );
    return () => {
      active = false;
    };
  }, [props.client, props.refValue.workspaceId, props.refValue.sessionId]);
  const run = async (method: string) => {
    setBusy(true);
    setError('');
    try {
      await props.client.callControl(method, {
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
      });
      await load();
    } catch {
      setError('操作未完成，目标保持服务端状态。请重试核对。');
    } finally {
      setBusy(false);
    }
  };
  const labels: Record<string, string> = {
    active: '进行中',
    paused: '已暂停',
    completed: '已完成',
    blocked: '等待处理',
    'limit-reached': '已达到上限',
    cleared: '已清除',
  };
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
        {value === undefined && !error ? <Spin /> : null}
        <label htmlFor="goal-objective">持续目标</label>
        <Input.TextArea
          autoFocus
          id="goal-objective"
          value={objective}
          onChange={(event) => setObjective(event.target.value)}
          rows={4}
          maxLength={8000}
          disabled={busy || value?.status === 'active'}
        />
        {value && value.status !== 'cleared' ? (
          <p role="status">
            {labels[value.status]} · 已完成 {value.turns} 轮
            {value.tokens === null ? ' · 用量待核对' : ` · 已使用 ${value.tokens} Token`}
          </p>
        ) : (
          <p>尚未设置持续目标。</p>
        )}
        <label>
          轮数上限{' '}
          <InputNumber
            aria-label="轮数上限"
            min={1}
            value={turns}
            onChange={(next) => setTurns(next)}
            placeholder="不单独限制"
            disabled={busy || value?.status === 'active'}
          />
        </label>
        <label>
          Token 上限{' '}
          <InputNumber
            aria-label="Token 上限"
            min={1}
            value={tokens}
            onChange={(next) => setTokens(next)}
            placeholder="不单独限制"
            disabled={busy || value?.status === 'active'}
          />
        </label>
        <p className="goal-notice">
          普通输入与待确认事项优先。达到上限、状态未知或应用重启后暂停。新目标使用只读权限与当前默认模型。
        </p>
        <Space wrap>
          <Button disabled={busy} onClick={() => void run('goal.read')}>
            刷新状态
          </Button>
          {value?.status === 'active' ? (
            <Button type="primary" loading={busy} onClick={() => void run('goal.pause')}>
              暂停
            </Button>
          ) : (
            <>
              <Button
                type="primary"
                loading={busy}
                disabled={!objective.trim() || value === undefined}
                onClick={() => void run('goal.set')}
              >
                保存并开始
              </Button>
              {value && ['paused', 'blocked', 'limit-reached'].includes(value.status) ? (
                <Button disabled={busy} onClick={() => void run('goal.resume')}>
                  继续原目标
                </Button>
              ) : null}
            </>
          )}
          <Button
            danger
            disabled={!value || value.status === 'cleared' || busy}
            onClick={() => void run('goal.clear')}
          >
            清除目标
          </Button>
        </Space>
      </div>
    </ConfigProvider>
  );
}
