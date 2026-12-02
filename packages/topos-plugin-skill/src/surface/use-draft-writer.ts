import { useEffect, useRef, useState } from 'react';
import type { draftQueue } from './reader-session.js';

export function useDraftWriter(queue: ReturnType<typeof draftQueue>) {
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const version = useRef(0);
  useEffect(() => {
    version.current += 1;
    setStatus('idle');
    return () => {
      version.current += 1;
    };
  }, [queue]);
  const put = async (body: string) => {
    const current = ++version.current;
    setStatus('saving');
    try {
      await queue.put(body);
      if (current === version.current) {
        setStatus('saved');
      }
    } catch (error) {
      if (current === version.current) {
        setStatus('failed');
      }
      throw error;
    }
  };
  return {
    status,
    put,
    flush: queue.flush,
    restored: () => setStatus('saved'),
    reset: () => {
      version.current += 1;
      setStatus('idle');
    },
  };
}
