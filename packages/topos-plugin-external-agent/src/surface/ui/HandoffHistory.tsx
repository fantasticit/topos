import { useEffect, useState } from 'react';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import { OperationError, ErrorDetails } from './OperationError.js';
import styles from './monitor.module.css';

const STATUS: Readonly<Record<string, string>> = {
  pending: '等待交接',
  dispatching: '正在交接',
  dispatched: '已交给目标',
  failed: '交接失败',
  uncertain: '交接结果待确认',
};
export function HandoffHistory({
  port,
  items,
}: {
  port: ExternalAgentPort;
  items: NonNullable<ExternalTaskView['handoffs']>;
}) {
  const [names, setNames] = useState<Record<string, string>>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setNames(undefined);
    setError('');
    void port
      .list()
      .then(({ profiles }) => {
        if (active) {
          setNames(Object.fromEntries(profiles.map((profile) => [profile.id, profile.name])));
        }
      })
      .catch((failure: unknown) => {
        if (active) {
          setError(String(failure));
        }
      });
    return () => {
      active = false;
    };
  }, [port, retry]);
  const missingName = error ? '参与者名称暂不可用' : '参与者名称读取中';
  return (
    <section className={styles.stack} aria-label="交接记录">
      <h3>交接记录</h3>
      <p className={styles.muted}>交接完成表示任务已提交给目标，执行结果请查看目标的运行记录。</p>
      {error ? (
        <OperationError
          title="参与者名称暂时无法读取"
          error={error}
          guidance="交接记录仍保留，请重新加载参与者名称。"
          retry={() => setRetry((value) => value + 1)}
        />
      ) : null}
      <ul className={styles.history}>
        {items.map((item) => (
          <li key={item.id}>
            {item.targets
              .map((id) => (names ? (names[id] ?? '未找到参与者名称') : missingName))
              .join('、')}{' '}
            · {STATUS[item.status] ?? '状态未提供'}
            {item.error ? <ErrorDetails error={item.error} /> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
