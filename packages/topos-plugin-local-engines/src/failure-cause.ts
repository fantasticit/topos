/**
 * **失败的类别是结构化字段，不是一句话。**
 *
 * 平台进程拒绝把稳定码挂在 `error.code` 上，命令行的登录失效有自己的枚举值；从前每一层都把它们
 * 降成一句话，下游再用正则猜，猜不中一律落到「版本不兼容」。这里只做两件事：按字段读出类别，
 * 以及在真实原因进入详情之前脱敏。类别只是协议字段，不直接当产品文字摆给用户。
 */
export type FailureCause =
  /** 按命令名找不到程序。 */
  | 'program-missing'
  /** 已授权路径上的程序内容变了：程序更新后摘要失效。 */
  | 'program-changed'
  /** 没有对应授权：从未授权，或插件更新后需要重新授权。 */
  | 'grant-missing'
  /** 已证实缺少所需能力（参数、子命令或方法）。 */
  | 'capability-missing'
  /** 程序报告未登录或登录已失效。 */
  | 'signed-out'
  /** 账号用量上限：程序以结构化字段报出，本轮因此失败（不是瞬时限流）。 */
  | 'usage-limit'
  /** 平台拒绝启动（插件未激活、部署策略、作用域等），原始拒绝码另存 `reason`。 */
  | 'platform-denied'
  /** 网络或连接失败。 */
  | 'transport'
  /** 运行环境缺依赖（例如找不到解释器）。 */
  | 'dependency'
  | 'unknown';

export const FAILURE_CAUSES: readonly FailureCause[] = [
  'program-missing',
  'program-changed',
  'grant-missing',
  'capability-missing',
  'signed-out',
  'usage-limit',
  'platform-denied',
  'transport',
  'dependency',
  'unknown',
];

export function failureCauseOf(value: unknown): FailureCause | undefined {
  return FAILURE_CAUSES.includes(value as FailureCause) ? (value as FailureCause) : undefined;
}

const DENIAL_CODE = /^[a-z][a-z0-9-]{0,63}$/u;

/** 平台进程能力的拒绝码（小写连字符）；沿 `cause` 链找，包装过的错误也读得到。 */
export function processDenialOf(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && typeof current === 'object' && current !== null; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && DENIAL_CODE.test(code)) {
      return code;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * 授权记下的程序文件已解析不到（例如旧版本目录被清理）。它本身说不清是「卸载了」还是
 * 「换了位置」，要由调用方按命令名重新找一遍再定。
 */
export const EXECUTABLE_RESOLUTION_FAILED = 'executable-resolution-failed';

/** 拒绝码对应的类别：只有摘要不一致才算程序更新，缺授权单列，其余都是平台拒绝。 */
export function denialCause(code: string): FailureCause {
  if (code === 'executable-mismatch') {
    return 'program-changed';
  }
  return code === 'grant-missing-or-revoked' || code === 'grant-missing-or-stale'
    ? 'grant-missing'
    : 'platform-denied';
}

const TRANSPORT =
  /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|network error|connection refused|socket hang up/iu;
const DEPENDENCY = /^env: .+: No such file or directory|command not found|cannot find module/imu;

/** 只凭进程给出的输出与退出码能说出的类别；说不准即 `unknown`。 */
export function textCause(text: string, exitCode?: number | null): FailureCause {
  if (exitCode === 127 || DEPENDENCY.test(text)) {
    return 'dependency';
  }
  return TRANSPORT.test(text) ? 'transport' : 'unknown';
}

const DETAIL_LIMIT = 300;

/**
 * 真实原因进详情之前脱敏：主目录路径收成 `~`，邮箱与疑似令牌换成掩码，再截到一屏能读完的长度。
 */
export function redactDetail(text: string): string {
  const redacted = text
    .replace(/(?:\/Users|\/home)\/[^/\s'"]+/gu, '~')
    .replace(/[A-Za-z]:\\Users\\[^\\\s'"]+/gu, '~')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu, '***@***')
    .replace(/\b(?:sk|pk|ghp|gho|xox[a-z])[-_][A-Za-z0-9_-]{8,}/gu, '***')
    .replace(/\bBearer\s+\S+/giu, 'Bearer ***')
    .replace(/\b[A-Za-z0-9_-]{40,}\b/gu, '***')
    .trim();
  return redacted.length > DETAIL_LIMIT ? `${redacted.slice(0, DETAIL_LIMIT)}…` : redacted;
}
