import { useEffect, useState } from 'react';
import { Alert } from 'antd';
import { ExternalDeliveredInput } from './ExternalDeliveredInput.js';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import styles from './external-agent.module.css';
import { currentTurn } from '../model/task-view.js';

/** 读取中与历史轮次两种缺内容的形态各说各的，别拿同一句话糊过去。 */
function DeliveredBody(props: { error: string; input?: string | undefined; pending: boolean }) {
  if (props.error !== '') {
    return <Alert type="error" title={props.error} />;
  }
  if (props.input !== undefined) {
    return <ExternalDeliveredInput text={props.input} />;
  }
  return <p>{props.pending ? '正在读取已记录内容…' : '该历史轮次尚无可读取的交付快照。'}</p>;
}

export function ExternalTurnInfo(props: {
  port: ExternalAgentPort;
  sessionId: string;
  task: ExternalTaskView;
  instructionId?: string | undefined;
  section: string;
}) {
  const turn = currentTurn(props.task, props.instructionId);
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
    /*
     * **这一段是分层，不是转储。**
     *
     * 此前它把整份请求体原样贴出来：满屏 `\n` 与 `\"`，`"omittedMessages":0` 一类的
     * JSON 骨架混在正文里，而最重要的那句本轮指令埋在末尾。拆开之后原始请求体没删，
     * 收进「原始请求体」那个默认收起的折叠段——排障要的就是它。
     */
    return (
      <section className={styles.center} data-external-delivered={props.task.id}>
        <h3>实际发送内容</h3>
        <DeliveredBody error={error} input={input} pending={turn !== undefined} />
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
        <p className={styles.usagePending}>
          本轮全部模型请求的累计值，每次请求重新读取的缓存都计入在内，不代表单次请求大小或当前上下文占用。
        </p>
      ) : null}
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
