import { useCallback, useEffect, useRef, useState } from 'react';

import type { PreferenceCall } from '../model/preference-port.js';
export type { PreferenceCall } from '../model/preference-port.js';

/** 保留最后一次完整结果；过期读取不得覆盖保存或新的作用域。 */
export function usePreferenceResource<T>(
  call: PreferenceCall,
  method: string,
  params: Record<string, unknown> = {},
  visible = true,
) {
  const [record, setRecord] = useState<{ scope: string; call: PreferenceCall; value: T } | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const epoch = useRef(0);
  const pending = useRef(false);
  const key = JSON.stringify(params);
  const scope = `${method}\0${key}`;
  const active = useRef({ scope, call });
  active.current = { scope, call };
  const value = record?.scope === scope && record.call === call ? record.value : null;
  const cancel = useCallback(() => {
    epoch.current++;
  }, []);
  const refresh = useCallback(async () => {
    const generation = ++epoch.current;
    setLoading(true);
    setError('');
    try {
      const result = await call(method, JSON.parse(key) as Record<string, unknown>);
      if (generation === epoch.current) {
        setRecord({ scope, call, value: result as T });
      }
    } catch {
      if (generation === epoch.current) {
        setError('设置暂时无法读取。请检查连接后重试。');
      }
    } finally {
      if (generation === epoch.current) {
        setLoading(false);
      }
    }
  }, [call, method, key, scope]);
  useEffect(() => {
    if (visible) {
      void refresh();
    }
    return cancel;
  }, [visible, refresh, cancel]);
  const execute = async (operation: () => Promise<unknown>) => {
    if (pending.current) {
      throw new Error('设置正在保存。');
    }
    pending.current = true;
    epoch.current++;
    setSaving(true);
    setError('');
    try {
      await operation();
      if (active.current.scope === scope && active.current.call === call) {
        await refresh();
      }
    } catch (cause) {
      setError('设置未能保存，当前输入已保留。请重新读取设置并重试。');
      throw cause;
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };
  return { value, loading, error, saving, refresh, execute };
}
