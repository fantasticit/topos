/**
 * 内核只用稳定的英文错误码，不写给用户看的句子；怎么对用户说由工具层决定。
 */
export const BROWSER_ERROR_CODES = [
  /** 浏览器起不来（程序不可用、资料目录被占用等）。 */
  'BROWSER_LAUNCH_FAILED',
  /** 内核已被关闭，不再接受调用；需要时由持有方另建一个。 */
  'BROWSER_CLOSED',
  /** 开标签页失败：浏览器没有按时交出新页面。 */
  'BROWSER_OPEN_FAILED',
  /** 地址不是 http / https。 */
  'BROWSER_URL_INVALID',
  /** 入参不合法（长度、偏移、超时等）。 */
  'BROWSER_INPUT_INVALID',
  /** 标签页不存在，或不属于这个会话。两种情况对外不区分。 */
  'BROWSER_TAB_NOT_FOUND',
  /** 编号写法不对，或当前快照里没有这个编号。 */
  'BROWSER_REF_INVALID',
  /** 编号所属的快照已作废（页面导航过、取过新快照，或拿到别的标签页用）。须重新取快照。 */
  'BROWSER_REF_STALE',
  /** 编号落在一个未获准站点的内嵌框架里（或就是那个框架元素），内核拒绝操作。 */
  'BROWSER_FRAME_BLOCKED',
  /** 目标是密码、一次性验证码或银行卡字段，内核拒绝代填。 */
  'BROWSER_FIELD_SENSITIVE',
  /**
   * 动作会提交含密码或银行卡字段的表单，而调用方没有按敏感提交放行（快照之后页面变了，预判
   * 没有算到它）。动作没有执行；须重新取快照再发起。
   */
  'BROWSER_SUBMIT_UNCONFIRMED',
  /** 上传的目标不是文件输入框（`input[type=file]`）。文件没有设上。 */
  'BROWSER_NOT_FILE_INPUT',
  /** 站点闸门不放行：导航未发生，或拒绝在未放行的站点上执行动作。 */
  'BROWSER_ORIGIN_BLOCKED',
  /** 导航失败（连不上、超时等）。 */
  'BROWSER_NAVIGATION_FAILED',
  /** 动作在时限内没能完成：元素可能已不在、被遮挡或不可操作。 */
  'BROWSER_ACTION_TIMEOUT',
  /** 动作执行出错（非超时）。 */
  'BROWSER_ACTION_FAILED',
  /** 等待的条件在时限内没有满足。 */
  'BROWSER_WAIT_TIMEOUT',
  /** 调用方的取消信号已中止：这次调用没有执行，或在中途放弃。 */
  'BROWSER_CANCELLED',
] as const;

export type BrowserErrorCode = (typeof BROWSER_ERROR_CODES)[number];

export class BrowserKernelError extends Error {
  constructor(
    readonly code: BrowserErrorCode,
    /** 给日志看的技术细节，不保证稳定，不要拿给用户或据此分支。 */
    readonly detail?: string,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`);
    this.name = 'BrowserKernelError';
  }
}

/** 取消信号已中止就以 `BROWSER_CANCELLED` 抛出；没有信号即不可取消。 */
export function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) {
    throw new BrowserKernelError('BROWSER_CANCELLED');
  }
}

export function detailOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
