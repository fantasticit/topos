import { useState } from 'react';
import { Alert } from 'antd';
import { Button, Checkbox } from '@topos/ui/controls.js';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import { ContextReading } from './ContextReading.js';
import { ContextWarning } from './ContextWarning.js';
import { EXECUTION_PHASES } from '../model/monitor.js';
import { currentTurn } from '../model/task-view.js';
import styles from './monitor.module.css';
import { HandoffHistory } from './HandoffHistory.js';
import { ErrorDetails, OperationError } from './OperationError.js';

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
        <dt>本轮发送量</dt>
        <dd>
          {observation?.sent
            ? `${observation.sent.bytes.toLocaleString()} 字节 · ${observation.sent.characters.toLocaleString()} 字符`
            : '未提供'}
        </dd>
        <dt>上下文容量</dt>
        <dd>
          {observation?.capacity
            ? `${observation.capacity.value.toLocaleString()} tokens · ${observation.capacity.source === 'provider' ? '运行时报告' : '配置或估算'}`
            : '未提供'}
        </dd>
        <dt>最后活动</dt>
        <dd>{observation ? new Date(observation.lastActivityAt).toLocaleString() : '未提供'}</dd>
        <dt>指令接收情况</dt>
        <dd>{DELIVERY[turn?.delivery?.status ?? ''] ?? '未提供'}</dd>
        <dt>历史内容准备</dt>
        <dd>
          {turn?.contextPacket
            ? `${turn.contextPacket.mode === 'incremental' ? '追加内容' : '重新准备'} · 完整发送 ${turn.contextPacket.completeIds.length} 条 · 省略 ${turn.contextPacket.omittedCount ?? turn.contextPacket.omittedIds.length} 条 · 部分发送 ${turn.contextPacket.truncatedIds.length} 条`
            : '尚无可用记录'}
        </dd>
      </dl>
      <p className={styles.muted}>
        最近输入量仅代表上一次模型请求；累计输入和缓存用量不代表当前窗口占用。未知值不参与百分比计算。
      </p>
      <Button onClick={props.onInput}>查看实际发送内容</Button>
      <details className={styles.errorDetails}>
        <summary>诊断数据</summary>
        <p className={styles.muted}>以下内部编号仅供排查记录；上下文版本不代表业务轮次。</p>
        <pre>
          {JSON.stringify(
            {
              contextGeneration: observation?.generation ?? null,
              messageIds: turn?.contextPacket?.messageIds ?? null,
              omittedIds: turn?.contextPacket?.omittedIds ?? null,
              truncatedIds: turn?.contextPacket?.truncatedIds ?? null,
              continuationSources:
                task.continuations?.map((item) => ({
                  id: item.id,
                  generation: item.sourceGeneration,
                })) ?? null,
            },
            null,
            2,
          )}
        </pre>
      </details>
      <div className={styles.toolbar}>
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
      <h3>会话续接记录</h3>
      {task.continuations?.length ? (
        <ol className={styles.history}>
          {task.continuations.map((item) => (
            <li key={item.id}>
              {new Date(item.at).toLocaleString()} · {CONTINUATION[item.status] ?? '状态未提供'}
              {item.usage
                ? ` · 摘要 ↑ ${item.usage.inputTokens} ↓ ${item.usage.outputTokens}`
                : ' · 摘要用量未提供'}
              {item.error ? <ErrorDetails error={item.error} /> : null}
            </li>
          ))}
        </ol>
      ) : (
        <p>尚无会话续接记录。</p>
      )}
      {task.handoffs?.length ? <HandoffHistory port={port} items={task.handoffs} /> : null}
      {error ? (
        <OperationError
          title="上下文操作尚未确认完成"
          error={error}
          guidance="请刷新任务状态后再决定是否重试；结果不确定的指令仍需先核对执行记录。"
          busy={busy}
          retry={() => void perform(async () => {})}
        />
      ) : null}
    </section>
  );
}
