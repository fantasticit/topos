/**
 * 一款引擎的代跑登录进度（设置页一行与输入框恢复行共用）。挂上时读一次后台进度（别处已开始的
 * 登录照样接上）；进行中每秒问一次，直到结束：成功交给 `onSucceeded`（调用方去检测），取消即
 * 清掉（回到「尚未登录」，不另提示），失败与超时留着供判据表摆 ④b / ④c。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { startLogin } from '../model/engine-operations.js';
import type { EngineProgram, LocalEnginesPort, LoginProgress } from '../model/types.js';

/** 轮询间隔：只是询问后台进度的节拍，不是等待某件事的时长。 */
export const LOGIN_POLL_MS = 1000;

const RUNNING: readonly LoginProgress['phase'][] = ['starting', 'waiting'];

export interface EngineLogin {
  /** 没有进行中或刚结束的登录时为 undefined；必传键，读者不必区分「没给」与「没有」。 */
  readonly progress: LoginProgress | undefined;
  /** 正在申请授权或启动登录进程（按钮忙碌）。 */
  readonly starting: boolean;
  start(): Promise<void>;
  cancel(): Promise<void>;
  /** 用户另做了别的动作（检测、授权、撤销）后，上一次登录的失败或超时不再作数。 */
  clear(): void;
}

export function useEngineLogin(
  port: LocalEnginesPort,
  profile: EngineProgram | undefined,
  onSucceeded: () => void,
): EngineLogin {
  const [progress, setProgress] = useState<LoginProgress>();
  const [starting, setStarting] = useState(false);
  const succeeded = useRef(onSucceeded);
  succeeded.current = onSucceeded;
  const settle = useCallback((next: LoginProgress) => {
    if (next.phase === 'succeeded') {
      setProgress(undefined);
      succeeded.current();
      return;
    }
    setProgress(next.phase === 'cancelled' || next.phase === 'idle' ? undefined : next);
  }, []);
  const id = profile?.id;
  useEffect(() => {
    setProgress(undefined);
    if (id === undefined) {
      return;
    }
    let live = true;
    void port.login(id, 'status').then(
      (next) => {
        if (live && RUNNING.includes(next.phase)) {
          setProgress(next);
        }
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [port, id]);
  const running = progress !== undefined && RUNNING.includes(progress.phase);
  useEffect(() => {
    if (!running || id === undefined) {
      return;
    }
    const timer = setInterval(() => {
      void port.login(id, 'status').then(settle, () => undefined);
    }, LOGIN_POLL_MS);
    return () => clearInterval(timer);
  }, [port, id, running, settle]);
  return {
    progress,
    starting,
    async start() {
      if (profile === undefined) {
        return;
      }
      setStarting(true);
      try {
        const next = await startLogin(port, profile);
        if (next !== undefined) {
          settle(next);
        }
      } finally {
        setStarting(false);
      }
    },
    async cancel() {
      if (id !== undefined) {
        settle(await port.login(id, 'cancel'));
      }
    },
    clear: () => setProgress(undefined),
  };
}
