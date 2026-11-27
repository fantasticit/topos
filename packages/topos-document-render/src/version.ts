/**
 * `soffice --version` 的解析与最低版本判定（版本检查）。
 *
 * 输出形如 `LibreOffice 24.8.4.2 …` 或 `LibreOfficeDev 26.8.0.0.alpha0 …`。
 * 只接受 LibreOffice 正式版与开发版；Collabora、OpenOffice 的独立版本号不能直接与
 * LibreOffice 最低版本比较。解析不出就答 `undefined`，**不猜**。
 */

export interface SofficeVersion {
  readonly major: number;
  readonly minor: number;
  /** 版本串（如 `24.8.4.2` 或 `26.8.0.0.alpha0`），供状态与缓存使用。 */
  readonly text: string;
  /** 开发版或预发布版，缺省为正式版。 */
  readonly kind?: 'development' | 'prerelease';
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
  const match =
    /^[ \t]*(LibreOfficeDev|LibreOffice)\s+(\d+)\.(\d+)((?:\.\d+)*)(?:\.(alpha|beta|rc)(\d+))?(?=\s|$)/mu.exec(
      output,
    );
  if (match === null) {
    return undefined;
  }
  let kind: SofficeVersion['kind'];
  if (match[1] === 'LibreOfficeDev') {
    kind = 'development';
  } else if (match[5] !== undefined) {
    kind = 'prerelease';
  }
  return {
    major: Number(match[2]),
    minor: Number(match[3]),
    text: `${match[2] ?? ''}.${match[3] ?? ''}${match[4] ?? ''}${match[5] === undefined ? '' : `.${match[5]}${match[6] ?? ''}`}`,
    ...(kind === undefined ? {} : { kind }),
  };
}

export function meetsMinimumVersion(
  version: SofficeVersion,
  minimum: Readonly<{ major: number; minor: number }> = MINIMUM_SOFFICE_VERSION,
): boolean {
  return (
    version.major > minimum.major ||
    (version.major === minimum.major &&
      (version.minor > minimum.minor ||
        (version.minor === minimum.minor && version.kind === undefined)))
  );
}
