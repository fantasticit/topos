import { useEffect, useRef, useState } from 'react';

export interface PageLocationPort {
  call(method: string, input?: Readonly<Record<string, unknown>>): Promise<unknown>;
  onLocation?(listener: (value: string | null) => void): () => void;
}
/** 位置只保存界面选择，不保存草稿、凭据或业务执行状态。恢复不会调用操作回调。 */
export function usePageLocation<T>(port: PageLocationPort | undefined, initial: T) {
  const [value, setValue] = useState(initial);
  const initialValue = useRef(initial);
  const currentValue = useRef(value);
  currentValue.current = value;
  const generation = useRef(0);
  useEffect(() => {
    let active = true;
    const revision = generation.current;
    const restore = (raw: string | null) => {
      try {
        const next =
          raw === null ? initialValue.current : ((JSON.parse(raw) ?? initialValue.current) as T);
        currentValue.current = next;
        setValue(next);
      } catch {
        setValue(initialValue.current);
      }
    };
    void port
      ?.call('navigation.location')
      .then((raw) => {
        if (active && revision === generation.current && typeof raw === 'string') {
          restore(raw);
        }
      })
      .catch(() => undefined);
    const unsubscribe = port?.onLocation?.((raw) => {
      generation.current += 1;
      restore(raw);
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [port]);
  const navigate = (next: T | ((current: T) => T)) => {
    const target =
      typeof next === 'function' ? (next as (value: T) => T)(currentValue.current) : next;
    currentValue.current = target;
    generation.current += 1;
    setValue(target);
    void port
      ?.call('navigation.location', { value: JSON.stringify(target ?? null) })
      .catch(() => undefined);
  };
  const initialize = (next: T) => {
    initialValue.current = next;
    if (generation.current === 0) {
      currentValue.current = next;
      setValue(next);
    }
  };
  return [value, navigate, initialize] as const;
}
