/**
 * 三项探测共用的一句话：把抛出来的东西说成人话。
 *
 * 抛出来的不一定是 `Error`（异步栈里什么都可能被 throw）。转成字符串而不是重抛，
 * 是因为自检的存在意义就是在环境不全时说清缺了什么——它自己先崩掉，等于把
 * "哪里坏了"换成了"整个都坏了"。
 */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
