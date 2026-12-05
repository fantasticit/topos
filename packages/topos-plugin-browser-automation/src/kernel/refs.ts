/**
 * 元素编号的代次。
 *
 * 浏览器给的原始编号只对所在页面最近一次快照有效，而且页面换了以后继续用旧编号不会
 * 立刻失败，只会等到超时。所以内核自己记代次：每取一次快照发一个全局递增的序号，
 * 对外编号写成 `<序号>.<原始编号>`；标签页只认自己当前那一代，其余一律当场报过期。
 * 序号全局唯一，所以把编号拿到别的标签页用同样对不上。
 *
 * 原始编号的写法不固定（`e53`、`f1e23` 都出现过），只当不透明字符串原样传回，不解析。
 */
import { BrowserKernelError } from './errors.js';

export interface RefGeneration {
  readonly seq: number;
  /** 这次快照里出现过的全部原始编号。 */
  readonly refs: ReadonlySet<string>;
  /** 这次快照里因为落在未获准站点的内嵌框架里而没有给出的原始编号。 */
  readonly withheld: ReadonlySet<string>;
  /** 可能是提交入口的原始编号及其在快照里的角色；执行前复核敏感提交时用。 */
  readonly submitRoles: ReadonlyMap<string, string>;
}

export function createRefClock() {
  let seq = 0;
  return {
    next(): number {
      seq += 1;
      return seq;
    },
  };
}

export type RefClock = ReturnType<typeof createRefClock>;

export function encodeRef(seq: number, rawRef: string): string {
  return `${seq}.${rawRef}`;
}

const REF_PATTERN = /^(\d+)\.(\S+)$/u;

/** 把对外编号还原成当前代次里的原始编号；对不上就报错，不猜。 */
export function resolveRef(
  current: Omit<RefGeneration, 'submitRoles'> | undefined,
  ref: string,
): string {
  const match = REF_PATTERN.exec(ref);
  const rawRef = match?.[2];
  if (match === null || rawRef === undefined) {
    throw new BrowserKernelError('BROWSER_REF_INVALID');
  }
  if (current === undefined || Number(match[1]) !== current.seq) {
    throw new BrowserKernelError('BROWSER_REF_STALE');
  }
  if (current.withheld.has(rawRef)) {
    throw new BrowserKernelError('BROWSER_FRAME_BLOCKED');
  }
  if (!current.refs.has(rawRef)) {
    throw new BrowserKernelError('BROWSER_REF_INVALID');
  }
  return rawRef;
}
