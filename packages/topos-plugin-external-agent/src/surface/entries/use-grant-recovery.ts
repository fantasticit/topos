/**
 * 授权行的恢复动作（P0-A）：读收件人已落盘的检查结论给出恢复提示，并把动作接到既有流程上。
 *
 * - 重新检测：先走既有的检查授权（`process-grants.authorize`），再调本插件的 `external-agent.check`；
 *   授权预览按命令名找不到程序（`PROCESS_EXECUTABLE_NOT_FOUND`）即判未安装，不再去检查。
 * - 重新授权本机程序 / 授权运行：检查与运行两份授权各自独立失效，一次确认两份，再重新检测。
 * - 选择其他模型：只请平台打开输入框自带的模型菜单，由用户自己挑。
 *
 * 只作用于本插件自己的档案与控件；不安装、不升级、不替用户登录。
 */
import { useEffect, useMemo, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { createExternalAgentPort } from '../data/port.js';
import { recoveryOf, type Recovery, type RecoveryAction } from '../model/recovery.js';
import type { Availability, ExternalProfile } from '../model/types.js';

export interface GrantRecovery extends Recovery {
  readonly busy: RecoveryAction | undefined;
  readonly onAction: (action: RecoveryAction) => void;
}

/** 本地结论比已落盘的新才作数；落盘的那份更新了（别处又查过）就让位。 */
function newer(local: Availability | undefined, stored: Availability | undefined) {
  if (local === undefined) {
    return stored;
  }
  return (stored?.checkedAt ?? -1) > (local.checkedAt ?? -1) ? stored : local;
}

/** 授权预览失败时能说出的结论：找不到程序是未安装，其余只能说检查失败。 */
function previewFailure(error: unknown): Availability {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'PROCESS_EXECUTABLE_NOT_FOUND'
    ? { state: 'not-installed', cause: 'program-missing', checkedAt: Date.now() }
    : { state: 'check-failed', cause: 'unknown', checkedAt: Date.now() };
}

export function useGrantRecovery(
  client: PluginSurfaceClient,
  state: {
    readonly status: 'loading' | 'ready' | 'failed';
    readonly problem: string | undefined;
    readonly profile: ExternalProfile | undefined;
    readonly check: Availability | undefined;
    readonly retry: () => void;
  },
  modelMenu: boolean,
): GrantRecovery | undefined {
  const port = useMemo(() => createExternalAgentPort(client), [client]);
  const [local, setLocal] = useState<Availability>();
  const [busy, setBusy] = useState<RecoveryAction>();
  const profileId = state.profile?.id;
  useEffect(() => {
    setLocal(undefined);
  }, [profileId]);
  const { profile, retry } = state;
  if (state.status !== 'ready' || state.problem !== undefined || profile === undefined) {
    return undefined;
  }
  const recovery = recoveryOf(newer(local, state.check), profile.name, modelMenu);
  if (recovery === undefined) {
    return undefined;
  }
  const recheck = async (purpose: 'check' | 'both') => {
    try {
      if (port.authorize !== undefined && !(await port.authorize(profile, purpose))) {
        return;
      }
    } catch (error) {
      setLocal(previewFailure(error));
      return;
    }
    const result = await port.check(profile.id);
    setLocal({ ...result, checkedAt: result.checkedAt ?? Date.now() });
    retry();
  };
  const onAction = (action: RecoveryAction) => {
    if (action === 'choose-model') {
      void client.call('composer.openModelMenu').catch(() => undefined);
      return;
    }
    if (busy !== undefined) {
      return;
    }
    setBusy(action);
    void recheck(action === 'recheck' ? 'check' : 'both')
      .catch(() => setLocal({ state: 'check-failed', cause: 'unknown', checkedAt: Date.now() }))
      .finally(() => setBusy(undefined));
  };
  return { ...recovery, busy, onAction };
}
