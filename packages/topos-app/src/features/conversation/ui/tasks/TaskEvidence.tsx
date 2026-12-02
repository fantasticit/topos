import { useEffect, useState } from 'react';
import { ActionButton } from '@topos/ui/v6.js';
import { taskCall, taskError, useTaskRuntime } from './TaskRuntime.js';

export function TaskEvidence({ sessionId }: { sessionId: string }) {
  const runtime = useTaskRuntime();
  const [items, setItems] = useState<{ key: string; text: string }[]>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    setItems(undefined);
    void taskCall(runtime, 'task.evidence', { workspaceId: runtime.workspaceId, sessionId }).then(
      (value) => {
        if (active) {
          setItems(value as { key: string; text: string }[]);
        }
      },
      (reason) => {
        if (active) {
          setError(taskError(reason));
        }
      },
    );
    return () => {
      active = false;
    };
  }, [runtime, sessionId, retry]);
  if (error) {
    return (
      <div role="alert">
        {error}
        <ActionButton onClick={() => setRetry((value) => value + 1)}>重试</ActionButton>
      </div>
    );
  }
  if (items === undefined) {
    return <p role="status">正在读取历史记录…</p>;
  }
  if (items.length === 0) {
    return <p>该任务没有导入的静态历史记录。</p>;
  }
  return (
    <div>
      <p>以下为导入的历史记录，仅供查阅，不会重新执行。</p>
      {items.map((item) => (
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }} key={item.key}>
          {item.text}
        </pre>
      ))}
    </div>
  );
}
