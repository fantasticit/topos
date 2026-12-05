/**
 * 输入框恢复行的那份恢复（B-S5）：按收件引擎已落盘的结论与登录进度，从判据表（`engine-view.ts`）
 * 取恢复行那一列的说明与动作，并把动作接到与设置页共用的引擎动作上。
 *
 * - 重新检测：按现有授权再查一次，不弹授权（与设置页同名同义）。
 * - 使用本机账号、重新授权本机程序：一次申请检查与登录两份请求，确认后再查。
 * - 登录：行内代跑登录，等待、取消、超时与失败同设置页（B-S3）。
 * - 选择其他模型：只请平台打开输入框自带的模型菜单。打开本机编程助手设置：由调用方深链。
 */
import { useEffect, useMemo, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { createLocalEnginesPort } from '../data/port.js';
import {
  ENGINE_VIEWS,
  composerDisplayOf,
  reasonOf,
  type EngineAction,
  type EngineDisplay,
} from '../model/engine-view.js';
import { recheckEngine } from '../model/engine-operations.js';
import type { Availability, ExternalProfile, UsageLimit } from '../model/types.js';
import { engineActionWork } from '../shared/engine-action.js';
import { useEngineLogin } from '../shared/use-engine-login.js';

export { previewFailure } from '../model/engine-operations.js';

/** `reason`、`busy` 是必传键、值可为空：没有原因行、没有进行中的动作时显式给 undefined。 */
export interface GrantRecovery {
  readonly display: EngineDisplay;
  readonly message: string;
  readonly reason: { readonly source: string; readonly text: string } | undefined;
  readonly actions: readonly EngineAction[];
  readonly busy: EngineAction | undefined;
  readonly onAction: (action: EngineAction) => void;
  /** 是否暂停发送并标「尚未发送任务」（判据表那一格，用量上限为否）。 */
  readonly pending: boolean;
}

/** 浏览器定时器的上限（约 24.8 天）；更远的重置时刻先睡到上限再重算。 */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * 当前时刻，到 `until` 那一刻刷新一次：用量上限到重置时刻自动收起的唯一机制（不轮询）。
 */
function useNowUntil(until: number | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === undefined || until <= now) {
      return undefined;
    }
    const timer = setTimeout(() => setNow(Date.now()), Math.min(until - now, MAX_TIMER_MS));
    return () => clearTimeout(timer);
  }, [until, now]);
  return now;
}

/** 本地结论比已落盘的新才作数；落盘的那份更新了（别处又查过）就让位。 */
function newer(local: Availability | undefined, stored: Availability | undefined) {
  if (local === undefined) {
    return stored;
  }
  return (stored?.checkedAt ?? -1) > (local.checkedAt ?? -1) ? stored : local;
}

export function useGrantRecovery(
  client: PluginSurfaceClient,
  state: {
    readonly status: 'loading' | 'ready' | 'failed';
    readonly problem: string | undefined;
    readonly profile: ExternalProfile | undefined;
    readonly check: Availability | undefined;
    /** 这款引擎上一轮撞了账号用量上限的登记。 */
    readonly limit?: UsageLimit | undefined;
    readonly retry: () => void;
  },
  modelMenu: boolean,
): GrantRecovery | undefined {
  const port = useMemo(() => createLocalEnginesPort(client), [client]);
  const [local, setLocal] = useState<Availability>();
  const [busy, setBusy] = useState<EngineAction>();
  const { profile, retry } = state;
  const now = useNowUntil(state.limit?.resetsAt);
  const profileId = profile?.id;
  useEffect(() => {
    setLocal(undefined);
  }, [profileId]);
  const recheck = async () => {
    if (profile !== undefined) {
      setLocal(await recheckEngine(port, profile.id));
      retry();
    }
  };
  const login = useEngineLogin(port, profile, () => void recheck());
  if (state.status !== 'ready' || state.problem !== undefined || profile === undefined) {
    return undefined;
  }
  const check = newer(local, state.check);
  const display = composerDisplayOf(check, login.progress, state.limit, now);
  const composer = display === undefined ? undefined : ENGINE_VIEWS[display].composer;
  if (display === undefined || composer === undefined) {
    return undefined;
  }
  const run = (action: EngineAction, work: () => Promise<void>) => {
    if (busy !== undefined) {
      return;
    }
    setBusy(action);
    void work()
      .catch(() => setLocal({ state: 'check-failed', cause: 'unknown', checkedAt: Date.now() }))
      .finally(() => setBusy(undefined));
  };
  const subject = { name: profile.name, provider: profile.provider };
  const onAction = (action: EngineAction) => {
    if (action === 'choose-model') {
      void client.call('composer.openModelMenu').catch(() => undefined);
      return;
    }
    run(action, engineActionWork(action, { port, profile, login, recheck, onChecked: setLocal }));
  };
  const loginBusy = login.starting || login.progress?.phase === 'starting';
  return {
    display,
    message: composer.message(subject, { check, limit: state.limit, now }),
    reason: reasonOf(display, subject, check, login.progress),
    actions: composer.actions.filter((action) => modelMenu || action !== 'choose-model'),
    busy: busy ?? (loginBusy ? 'login' : undefined),
    onAction,
    pending: composer.pending !== false,
  };
}
