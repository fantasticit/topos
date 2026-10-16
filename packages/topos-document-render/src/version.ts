/**
 * `soffice --version` 的解析与最低版本判定（S1）。
 *
 * 输出形如 `LibreOffice 24.8.4.2 bcf2f6d…`（新版本号是「年.月」）或 `LibreOffice 7.6.4.1 …`。
 * 只取前两段数字；解析不出就答 `undefined`，由调用方按「无法运行」降级，**不猜**。
 */

export interface SofficeVersion {
  readonly major: number;
  readonly minor: number;
  /** 原样的版本串（如 `24.8.4.2`），给卡片显示用。 */
  readonly text: string;
}

/**
 * 最低可用版本：**TDF 当前仍在维护的最老主线**。这里拿它解析不可信文档，停止安全更新的
 * 版本不该用。
 *
 * 来源：The Document Foundation Wiki「ReleasePlan」（2026-10-15 读取）——25.8 已于
 * 2026-06-12 停止维护，26.2 维护至 2026-11-30，是当时仍在维护的最老一条。**主线到期就要
 * 跟着抬**（发行版自带的 7.x 会因此被判为版本过低，卡片会说清下一步）。
 */
export const MINIMUM_SOFFICE_VERSION: Readonly<{ major: number; minor: number }> = Object.freeze({
  major: 26,
  minor: 2,
});

export function parseSofficeVersion(output: string): SofficeVersion | undefined {
  const match = /LibreOffice\s+(\d+)\.(\d+)((?:\.\d+)*)/u.exec(output);
  if (match === null) {
    return undefined;
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    text: `${match[1] ?? ''}.${match[2] ?? ''}${match[3] ?? ''}`,
  };
}

export function meetsMinimumVersion(
  version: SofficeVersion,
  minimum: Readonly<{ major: number; minor: number }> = MINIMUM_SOFFICE_VERSION,
): boolean {
  return (
    version.major > minimum.major ||
    (version.major === minimum.major && version.minor >= minimum.minor)
  );
}
