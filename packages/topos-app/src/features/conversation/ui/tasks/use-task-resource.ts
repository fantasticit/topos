import { t } from '@/shared/i18n/locale.js';
import { describeTaskFailure } from '../../model/task-error.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTaskRequest } from './task-session-context.js';
/** 异步结果绑定当前连接与任务，切换后不把旧作用域结果写回。 */
export function useTaskResource<T>(
  method: string,
  params: Record<string, unknown> = {},
  scope: 'session' | 'connection' = 'session',
) {
  const { call, active } = useTaskRequest(scope);
  const [value, setValue] = useState<T>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const key = JSON.stringify(params);
  const cancel = useCallback(() => {
    generation.current++;
  }, []);
  const load = useCallback(async () => {
    const at = ++generation.current;
    setBusy(true);
    setError('');
    try {
      const result = (await call(method, JSON.parse(key))) as T;
      if (at === generation.current && active()) {
        setValue(result);
      }
      return result;
    } catch (cause) {
      const message = await describeTaskFailure(
        call,
        cause,
        t('本次操作未完成，请保留当前输入后重试。'),
      );
      if (at === generation.current && active()) {
        setError(message);
      }
      return undefined;
    } finally {
      if (at === generation.current && active()) {
        setBusy(false);
      }
    }
  }, [call, active, method, key]);
  useEffect(() => {
    setValue(undefined);
    void load();
    return cancel;
  }, [load, cancel]);
  const execute = async (action: () => Promise<unknown>) => {
    const at = ++generation.current;
    setBusy(true);
    setError('');
    try {
      await action();
      if (at === generation.current && active()) {
        await load();
      }
    } catch (cause) {
      const message = await describeTaskFailure(
        call,
        cause,
        t('本次操作未完成，请保留当前输入后重试。'),
      );
      if (at === generation.current && active()) {
        setError(message);
      }
    } finally {
      if (active()) {
        setBusy(false);
      }
    }
  };
  return { value, error, busy, load, execute, setError };
}
