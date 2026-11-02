import { useRef, useState } from 'react';

interface MemoryFeedback {
  readonly type: 'error' | 'warning';
  readonly title: string;
  readonly description: string;
}

/** 同步占位避免同一帧重复提交；失败只改变反馈，不改变已确认的数据。 */
export function useMemoryAction() {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<MemoryFeedback | null>(null);
  const run = async (action: () => Promise<void>): Promise<void> => {
    if (busy.current) {
      throw new Error('另一项操作尚未完成，请稍后重试。');
    }
    busy.current = true;
    setPending(true);
    setFeedback(null);
    try {
      await action();
    } finally {
      busy.current = false;
      setPending(false);
    }
  };
  const execute = async (title: string, action: () => Promise<void>): Promise<void> => {
    if (busy.current) {
      return;
    }
    try {
      await run(action);
    } catch (cause) {
      setFeedback({
        type: 'error',
        title,
        description: cause instanceof Error ? cause.message : '请求未完成，请稍后重试。',
      });
    }
  };
  return { pending, feedback, setFeedback, execute, run };
}
