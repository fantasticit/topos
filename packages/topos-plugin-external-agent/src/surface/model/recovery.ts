/**
 * **检查结论 → 恢复提示与动作**（P0-A；已批准文字 N14–N20，见 meyli-session-engines/approval.md）。
 *
 * 判据只有一处：`state + cause`。状态集合沿用已落盘的那几个值；同为「需要程序授权」，只有确认是
 * 本机程序更新导致摘要失效（`program-changed`）才用 N18/N19，从未授权或插件更新沿用既有授权提示
 * 与「授权运行」。版本不兼容在最低版本线实测前沿用既有「版本不兼容」文字，不渲染带版本号的提示。
 * 其余失败保留为「检查失败」，不冒充四类。类别值只进 `data-*`，不上屏。
 */
import { AVAILABILITY_LABELS, type Availability } from './types.js';

export type RecoveryKind =
  'missing' | 'version' | 'program-changed' | 'signed-out' | 'grant-required' | 'check-failed';

export type RecoveryAction = 'recheck' | 'choose-model' | 'reauthorize' | 'authorize-run';

export const RECOVERY_ACTION_LABELS: Readonly<Record<RecoveryAction, string>> = {
  recheck: '重新检测',
  'choose-model': '选择其他模型',
  reauthorize: '重新授权本机程序',
  'authorize-run': '授权运行',
};

export interface Recovery {
  readonly kind: RecoveryKind;
  /** 主提示，一句话。 */
  readonly message: string;
  /** 已脱敏的真实原因；只在没有专门提示的类别下作补充。 */
  readonly detail?: string | undefined;
  readonly actions: readonly RecoveryAction[];
}

function kindOf(check: Availability): RecoveryKind | undefined {
  switch (check.state) {
    case 'not-installed':
      return 'missing';
    case 'incompatible':
      return 'version';
    case 'not-authenticated':
      return 'signed-out';
    case 'permission-required':
      return check.cause === 'program-changed' ? 'program-changed' : 'grant-required';
    case 'check-failed':
      return 'check-failed';
    default:
      return undefined;
  }
}

const ACTIONS: Readonly<Record<RecoveryKind, readonly RecoveryAction[]>> = {
  missing: ['recheck', 'choose-model'],
  version: ['recheck', 'choose-model'],
  'signed-out': ['recheck', 'choose-model'],
  'program-changed': ['reauthorize', 'choose-model'],
  'grant-required': ['authorize-run'],
  'check-failed': [],
};

function messageOf(kind: RecoveryKind, engine: string, check: Availability): string {
  switch (kind) {
    case 'missing':
      return `尚未安装 ${engine}，请在终端安装后重新检测，或选择其他模型。`;
    case 'program-changed':
      return `本机 ${engine} 已更新，程序授权已失效；请重新授权后继续。`;
    case 'signed-out':
      return `${engine} 登录已失效，请在终端重新登录后重新检测。`;
    case 'grant-required':
      return check.detail ?? AVAILABILITY_LABELS['permission-required'];
    default:
      return AVAILABILITY_LABELS[check.state];
  }
}

/**
 * 设置页一次操作失败时该怎么说：授权预览按命令名找不到程序是「未安装」，用既有状态说出来，
 * 不当成操作错误；其余只给错误本身那句话，不带 `Error:` 前缀。
 */
export function operationFailure(failure: unknown): {
  readonly error: string;
  readonly availability?: Availability;
} {
  if ((failure as { code?: unknown } | null)?.code === 'PROCESS_EXECUTABLE_NOT_FOUND') {
    return {
      error: '',
      availability: { state: 'not-installed', cause: 'program-missing', checkedAt: Date.now() },
    };
  }
  return { error: failure instanceof Error ? failure.message : String(failure) };
}

/**
 * 这条结论该给什么恢复。没有结论、可用或待验证时不给（授权行照常说明授权）。
 * `modelMenu` 为假时不摆「选择其他模型」：此刻输入框没有可打开的模型菜单，摆出来就是死按钮。
 */
export function recoveryOf(
  check: Availability | undefined,
  engine: string,
  modelMenu: boolean,
): Recovery | undefined {
  const kind = check === undefined ? undefined : kindOf(check);
  if (check === undefined || kind === undefined) {
    return undefined;
  }
  const detailed = kind === 'version' || kind === 'check-failed';
  return {
    kind,
    message: messageOf(kind, engine, check),
    detail: detailed ? check.detail : undefined,
    actions: ACTIONS[kind].filter((action) => modelMenu || action !== 'choose-model'),
  };
}
