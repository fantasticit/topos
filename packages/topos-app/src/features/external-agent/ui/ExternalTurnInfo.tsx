import { useEffect, useState } from 'react';
import { Alert } from 'antd';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import styles from './external-agent.module.css';

export function ExternalTurnInfo(props: {
  port: ExternalAgentPort;
  sessionId: string;
  task: ExternalTaskView;
  instructionId?: string | undefined;
  section: string;
}) {
  const turn =
    props.task.turns?.find((item) => item.id === props.instructionId) ?? props.task.turns?.at(-1);
  const turnId = turn?.id;
  const [input, setInput] = useState<string>();
  const [error, setError] = useState('');
  useEffect(() => {
    let disposed = false;
    setInput(undefined);
    setError('');
    if (props.section === 'input' && turnId && props.port.input) {
      void props.port
        .input(props.sessionId, props.task.id, turnId)
        .then((text) => {
          if (!disposed) {
            setInput(text);
          }
        })
        .catch((failure: unknown) => {
          if (!disposed) {
            setError(String(failure));
          }
        });
    }
    return () => {
      disposed = true;
    };
  }, [props.port, props.sessionId, props.task.id, turnId, props.section]);
  if (props.section === 'input') {
    return (
      <section className={styles.center}>
        <h3>本轮指令</h3>
        <p>{turn?.text ?? props.task.task}</p>
        <h3>实际发送内容</h3>
        {error ? (
          <Alert type="error" title={error} />
        ) : (
          <pre className={styles.code}>
            {input ?? (turn ? '正在读取已记录内容…' : '该历史轮次尚无可读取的交付快照。')}
          </pre>
        )}
        <p>包含本轮指令与实际共享的对话历史；不包含外部程序未公开的内部上下文。</p>
      </section>
    );
  }
  if (props.section !== 'usage') {
    return null;
  }
  const usage = turn?.usage;
  return (
    <section className={styles.center}>
      <h3>本轮 Token 用量</h3>
      {usage ? (
        <dl className={styles.details}>
          <dt>输入</dt>
          <dd>{usage.inputTokens.toLocaleString()}</dd>
          <dt>输出</dt>
          <dd>{usage.outputTokens.toLocaleString()}</dd>
          <dt>缓存读取</dt>
          <dd>{usage.cachedInputTokens.toLocaleString()}</dd>
          <dt>缓存写入</dt>
          <dd>{usage.cacheWriteInputTokens.toLocaleString()}</dd>
          <dt>合计</dt>
          <dd>{(usage.inputTokens + usage.outputTokens).toLocaleString()}</dd>
        </dl>
      ) : (
        <p className={styles.usagePending}>
          {['awaiting-authorization', 'queued', 'running'].includes(props.task.status)
            ? '统计中'
            : '—'}
        </p>
      )}
      <p>输入包含缓存读取与写入，合计不重复累加缓存。仅显示程序报告的 token，不估算费用。</p>
      {turn?.finishedAt ? (
        <p>总耗时 {Math.round((turn.finishedAt - turn.at) / 1000)} 秒（含工具执行与结果交付）。</p>
      ) : null}
    </section>
  );
}
