import { useState } from 'react';
import { Alert, Button, Checkbox } from 'antd';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import { ContextReading } from './ContextReading.js';
import { ContextWarning } from './ContextWarning.js';
import { EXECUTION_PHASES } from '../model/monitor.js';
import { currentTurn } from '../model/task-view.js';
import styles from './monitor.module.css';

const DELIVERY: Readonly<Record<string, string>> = {
  prepared: '已准备',
  accepted: '已确认接收',
  completed: '已完成',
  'not-received': '未接收',
  uncertain: '结果不确定',
};
const CONTINUATION: Readonly<Record<string, string>> = {
  summarizing: '生成摘要',
  ready: '摘要已保存',
  fallback: '使用已有记录重建',
  completed: '换会话完成',
};

export function ExternalContext(props: {
  port: ExternalAgentPort;
  task: ExternalTaskView;
  sessionId: string;
  refresh: () => Promise<void>;
  onInput: () => void;
}) {
  const { port, task, sessionId } = props;
  const [confirmedId, setConfirmedId] = useState<string>();
  const identity = `${task.id}:${task.lastInstruction?.id ?? ''}`;
  const confirmed = confirmedId === identity;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const turn = currentTurn(task);
  const observation = task.observation;
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
      await props.refresh();
      setError('');
      setConfirmedId(undefined);
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };
  const disabled = busy || port.connected?.() === false;
  return (
    <section className={styles.stack} aria-label="上下文与续接">
      <ContextReading observation={observation} />
      <ContextWarning port={port} observation={observation} />
      <dl className={styles.metrics}>
        <dt>执行阶段</dt>
        <dd>{EXECUTION_PHASES[observation?.phase ?? ''] ?? '未提供'}</dd>
        <dt>原生会话代际</dt>
        <dd>{observation?.generation ?? '未提供'}</dd>
        <dt>本轮发送量</dt>
        <dd>
          {observation?.sent
            ? `${observation.sent.bytes.toLocaleString()} 字节 · ${observation.sent.characters.toLocaleString()} 字符`
            : '未提供'}
        </dd>
        <dt>窗口容量</dt>
        <dd>
          {observation?.capacity
            ? `${observation.capacity.value.toLocaleString()} tokens · ${observation.capacity.source === 'provider' ? '运行时报告' : '配置或估算'}`
            : '未提供'}
        </dd>
        <dt>最后活动</dt>
        <dd>{observation ? new Date(observation.lastActivityAt).toLocaleString() : '未提供'}</dd>
        <dt>投递结果</dt>
        <dd>{DELIVERY[turn?.delivery?.status ?? ''] ?? '未提供'}</dd>
        <dt>上下文构建</dt>
        <dd>
          {turn?.contextPacket
            ? `${turn.contextPacket.mode === 'incremental' ? '增量' : '重建'} · 完整消息 ${turn.contextPacket.completeIds.length} · 省略 ${turn.contextPacket.omittedCount ?? turn.contextPacket.omittedIds.length} · 截断 ${turn.contextPacket.truncatedIds.length}`
            : '旧记录未提供'}
        </dd>
      </dl>
      <p className={styles.muted}>
        最近输入量仅代表上一次模型请求；累计输入和缓存用量不代表当前窗口占用。未知值不参与百分比计算。
      </p>
      <Button onClick={props.onInput}>查看实际发送内容</Button>
      {turn?.contextPacket ? (
        <details>
          <summary>本轮消息来源</summary>
          <ul className={styles.history}>
            {turn.contextPacket.messageIds.map((id) => (
              <li key={id}>{id}</li>
            ))}
          </ul>
          <p>
            省略范围：{turn.contextPacket.omittedIds.join('、') || '无'}；截断消息：
            {turn.contextPacket.truncatedIds.join('、') || '无'}
          </p>
        </details>
      ) : null}
      <div className={styles.toolbar}>
        {port.pauseHandoffs ? (
          <Button
            disabled={disabled}
            onClick={() =>
              void perform(() => port.pauseHandoffs!(sessionId, task.id, !task.handoffsPaused))
            }
          >
            {task.handoffsPaused ? '恢复自动交接' : '暂停自动交接'}
          </Button>
        ) : null}
        {port.pauseContinuation ? (
          <Button
            disabled={disabled}
            onClick={() =>
              void perform(() =>
                port.pauseContinuation!(sessionId, task.id, !task.continuationPaused),
              )
            }
          >
            {task.continuationPaused ? '恢复自动续接' : '暂停自动续接'}
          </Button>
        ) : null}
      </div>
      {task.deliveryBlocked ? (
        <div className={styles.stack}>
          <Alert
            type="warning"
            title="上一轮接收结果不确定，后续指令已暂停。请先核对实际文件和执行日志。"
          />
          <Checkbox
            checked={confirmed}
            onChange={(event) => setConfirmedId(event.target.checked ? identity : undefined)}
          >
            我已核对上一轮结果，仅继续尚未执行的排队指令。
          </Checkbox>
          <Button
            disabled={disabled || !confirmed || !task.lastInstruction || !port.resumePending}
            onClick={() =>
              void perform(() => port.resumePending!(sessionId, task.id, task.lastInstruction!.id))
            }
          >
            继续排队指令
          </Button>
        </div>
      ) : null}
      <h3>换会话记录</h3>
      {task.continuations?.length ? (
        <ol className={styles.history}>
          {task.continuations.map((item) => (
            <li key={item.id}>
              {new Date(item.at).toLocaleString()} · {CONTINUATION[item.status] ?? item.status} ·
              来源代际 {item.sourceGeneration}
              {item.usage
                ? ` · 摘要 ↑ ${item.usage.inputTokens} ↓ ${item.usage.outputTokens}`
                : ' · 摘要用量未提供'}
              {item.error ? <Alert type="warning" title={item.error} /> : null}
            </li>
          ))}
        </ol>
      ) : (
        <p>尚无换会话记录。</p>
      )}
      {task.handoffs?.length ? (
        <details>
          <summary>交接记录（{task.handoffs.length}）</summary>
          <ul className={styles.history}>
            {task.handoffs.map((item) => (
              <li key={item.id}>
                {item.targets.join('、')} ·{' '}
                {(
                  {
                    pending: '等待派发',
                    dispatching: '正在派发',
                    dispatched: '已派发',
                    failed: '派发失败',
                    uncertain: '结果不确定',
                  } as Record<string, string>
                )[item.status] ?? item.status}
                {item.error ? ` · ${item.error}` : ''}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {error ? <Alert type="error" title={error} /> : null}
    </section>
  );
}
