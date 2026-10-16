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

/** 最低可用版本：更早的版本已停止安全更新，而这里拿它解析不可信文档。 */
export const MINIMUM_SOFFICE_VERSION: Readonly<{ major: number; minor: number }> = Object.freeze({
  major: 7,
  minor: 0,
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
