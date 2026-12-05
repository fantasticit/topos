/**
 * 设置页一行与输入框恢复行共用的引擎动作：登录、取消登录、重新检测、申请授权（使用本机账号 / 重新授权）。
 * 两处各自独有的入口（撤销授权、选择其他模型）由调用方先处理；这里只把动作翻译成一段要跑的工作。
 */
import type { EngineAction } from '../model/engine-view.js';
import { grantLocalAccounts } from '../model/engine-operations.js';
import type { Availability, EngineProgram, LocalEnginesPort } from '../model/types.js';
import type { EngineLogin } from './use-engine-login.js';

export interface EngineActionDeps {
  readonly port: LocalEnginesPort;
  readonly profile: EngineProgram;
  readonly login: EngineLogin;
  /** 按现有授权再查一次并把结论交给调用方。 */
  readonly recheck: () => Promise<void>;
  /** 申请授权没有成功、也不是用户取消时，平台给出的结论。 */
  readonly onChecked: (check: Availability) => void;
}

export function engineActionWork(
  action: EngineAction,
  deps: EngineActionDeps,
): () => Promise<void> {
  const { login } = deps;
  if (action === 'login') {
    return () => login.start().catch(deps.recheck);
  }
  if (action === 'cancel-login') {
    return login.cancel;
  }
  // 登录以外的动作开始前，先收起上一次登录留下的结局（超时、失败）。
  login.clear();
  if (action === 'recheck') {
    return deps.recheck;
  }
  return async () => {
    const granted = await grantLocalAccounts(deps.port, [deps.profile]);
    if (granted === 'granted') {
      await deps.recheck();
    } else if (granted !== 'declined') {
      deps.onChecked(granted);
    }
  };
}
