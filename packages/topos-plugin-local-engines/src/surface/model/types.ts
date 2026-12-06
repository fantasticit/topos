/** 引擎的合成档案（界面只读，不配置）。 */
export interface ExternalProfile {
  readonly id: string;
  readonly name: string;
  readonly provider: 'codex' | 'claude';
  readonly command: string;
  readonly enabled: boolean;
  readonly model?: string;
}
export interface Availability {
  readonly evidence?: 'execution';
  readonly successfulAt?: number;
  readonly state:
    | 'not-installed'
    | 'permission-required'
    | 'check-failed'
    | 'incompatible'
    | 'not-authenticated'
    | 'auth-unknown'
    | 'ready';
  /** 结论的真实类别（协议字段，不上屏）；同一状态下按它区分恢复动作。 */
  readonly cause?: import('../../failure-cause.js').FailureCause;
  readonly version?: string;
  readonly detail?: string;
  /** `program`：`detail` 是外部程序的原文（界面标出处）；缺省是本插件自己的话。 */
  readonly detailSource?: 'program';
  /** 安装说明地址（后台落盘的那一格）。 */
  readonly guideUrl?: string;
  /** 这条结论是什么时候得出的；老的后台不回这一格时界面只摆状态。 */
  readonly checkedAt?: number;
}

/** 一条落了盘的检查结论：`Availability` 加上它说的是哪个档案。 */
export interface ExternalCheck extends Availability {
  readonly profileId: string;
}

/** 两款引擎的合成档案与各自已落盘的检查结论，一次取回。 */
export interface ExternalAgentCatalog {
  readonly profiles: readonly ExternalProfile[];
  readonly checks: readonly ExternalCheck[];
  /** 新任务的默认权限档（E9）；用户从未改过即缺席。 */
  readonly defaultPermission?: SessionEnginePermission | undefined;
}

export type SessionEnginePermission = import('@topos/plugin-contract').SessionEnginePermission;

/** 本插件界面取数的口子（`data/port.ts`）。 */
export interface LocalEnginesPort {
  readonly scopeId?: string;
  connected?(): boolean;
  list(): Promise<ExternalAgentCatalog>;
  check(id: string): Promise<Availability>;
  /**
   * 一次授权检查与登录两份进程请求（「使用本机账号」，裁决 D-B3）；给几款就一次申请几款（「全部
   * 使用本机账号」，D-B4）。平台没交进程授权口时缺席。
   */
  authorize?(profiles: readonly EngineProgram[]): Promise<boolean>;
  /** 撤销这一款的检查与登录两份授权；平台没交撤销口时缺席。 */
  revoke?(profile: EngineProgram): Promise<void>;
  /** 应用代跑登录：开始、读进度、取消。 */
  login(id: string, action: 'start' | 'status' | 'cancel'): Promise<LoginProgress>;
  /** 用系统浏览器打开安装说明。 */
  openGuide?(url: string): Promise<void>;
  /** 本插件的任务一变就回调（订本插件的任务变化主题）。 */
  watch?(changed: () => void): () => void;
  /** 这款引擎上一轮撞了账号用量上限的登记；没有或读不到即 `undefined`（读不到不冒充上限）。 */
  usageLimit?(engineId: string): Promise<UsageLimit | undefined>;
  /** 设置新任务的默认权限档（E9）；交回落盘后的那一档。 */
  setDefaultPermission?(level: SessionEnginePermission): Promise<SessionEnginePermission>;
}

/** 用量上限登记（切片 C4-1）：与用户运行时同一份形状。 */
export type UsageLimit = import('../../usage-limit.js').UsageLimit;

export type EngineProgram = Pick<ExternalProfile, 'id' | 'provider' | 'command'>;

/** 登录进程的进度（后台 `local-engines.login.*` 交回）。 */
export interface LoginProgress {
  readonly phase:
    'idle' | 'starting' | 'waiting' | 'succeeded' | 'failed' | 'timed-out' | 'cancelled';
  readonly detail?: string;
}
export const AVAILABILITY_LABELS: Readonly<Record<Availability['state'], string>> = {
  'not-installed': '未找到程序',
  'permission-required': '需要程序授权',
  'check-failed': '检查失败',
  incompatible: '版本不兼容',
  'not-authenticated': '尚未登录',
  'auth-unknown': '认证状态未知',
  ready: '可用',
};
