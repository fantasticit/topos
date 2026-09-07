import { useRef, useState } from 'react';

/** 治理失败保留原数据，错误可见；同一页尚未完成的写入不重复提交。 */
export function useSecurityOperation() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const perform = async (action: () => Promise<unknown>): Promise<boolean> => {
    if (pending.current) {
      return false;
    }
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      return true;
    } catch (cause) {
      setError(
        `安全操作未完成：${cause instanceof Error ? cause.message : String(cause)} 请检查授权范围与后台服务后重试。`,
      );
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return { error, busy, perform };
}
