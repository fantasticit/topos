/**
 * 「先读后写」的登记册（design D5，`Edit` 的第一条前置约束）。
 *
 * 只记**解析后的真实路径**：`./a/../a.ts` 与 `a.ts` 指向同一个文件，
 * 按原始写法登记会让同一个文件在册子上有两个身份，于是「读过」这件事
 * 取决于模型上次碰巧怎么写路径——那不是约束，是抽签。
 *
 * 生存期是**一次运行**：跨运行沿用等于声称「上一轮读过的内容现在还成立」，
 * 而两轮之间文件完全可能被别人改过。宁可多读一次。
 */
export interface ReadLedger {
  /** 登记一次读取。写入成功后同样要登记——写完的人当然知道文件现在是什么。 */
  markRead(resolvedPath: string): void;
  hasRead(resolvedPath: string): boolean;
}

export function createReadLedger(): ReadLedger {
  const seen = new Set<string>();
  return {
    markRead: (resolvedPath: string) => {
      seen.add(resolvedPath);
    },
    hasRead: (resolvedPath: string) => seen.has(resolvedPath),
  };
}
