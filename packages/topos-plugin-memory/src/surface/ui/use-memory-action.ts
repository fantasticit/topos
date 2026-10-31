import { useRef, useState } from 'react';

/** 同步占位避免同一帧重复提交；失败只改变反馈，不改变已确认的数据。 */
export function useMemoryAction() {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const run = async (action: () => Promise<void>): Promise<void> => {
    if (busy.current) {
      throw new Error('另一项操作尚未完成，请稍后重试。');
    }
    busy.current = true;
    setPending(true);
    setError('');
    try {
      await action();
    } finally {
      busy.current = false;
      setPending(false);
    }
  };
  const execute = async (label: string, action: () => Promise<void>): Promise<void> => {
    if (busy.current) {
      return;
    }
    try {
      await run(action);
    } catch (cause) {
      setError(
        `${label}时遇到问题：${cause instanceof Error ? cause.message : String(cause)} 请重试；如内容已变化，请先刷新状态。`,
      );
    }
  };
  return { pending, error, execute, run };
}
