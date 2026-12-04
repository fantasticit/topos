import { UpdateFailure } from './failure.js';
/** 发行服务只解释标准版本与平台资产，不持有任何扩展能力知识。 */
const VERSION =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*))?(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/;
function versionOf(raw: string) {
  const match = VERSION.exec(raw);
  if (!match || match[4]?.split('.').some((part) => /^0\d+$/.test(part))) {
    throw new Error('发行版本格式无效，请重新检查更新。');
  }
  return { core: match.slice(1, 4).map(BigInt), pre: match[4]?.split('.') };
}
function compareIdentifier(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  const numericA = /^\d+$/.test(a);
  const numericB = /^\d+$/.test(b);
  if (numericA && numericB) {
    return BigInt(a) > BigInt(b) ? 1 : -1;
  }
  if (numericA !== numericB) {
    return numericA ? -1 : 1;
  }
  return a > b ? 1 : -1;
}
export function compareVersions(a: string, b: string): number {
  const left = versionOf(a);
  const right = versionOf(b);
  for (let i = 0; i < 3; i++) {
    if (left.core[i] !== right.core[i]) {
      return left.core[i]! > right.core[i]! ? 1 : -1;
    }
  }
  if (!left.pre || !right.pre) {
    return Number(!left.pre) - Number(!right.pre);
  }
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i++) {
    if (left.pre[i] === undefined) {
      return -1;
    }
    if (right.pre[i] === undefined) {
      return 1;
    }
    const compared = compareIdentifier(left.pre[i]!, right.pre[i]!);
    if (compared) {
      return compared;
    }
  }
  return 0;
}
export interface ReleaseAsset {
  name: string;
  url: string;
  size: number;
}
export interface ReleaseCandidate {
  tag: string;
  version: string;
  notes: string;
  publishedAt?: number | undefined;
  asset?: ReleaseAsset | undefined;
  checksums?: ReleaseAsset | undefined;
  hasUpdater: boolean;
}
function assetOf(raw: unknown): ReleaseAsset[] {
  if (typeof raw !== 'object' || raw === null) {
    return [];
  }
  const value = raw as Record<string, unknown>;
  if (
    typeof value.name !== 'string' ||
    !/^[\w.+-]+$/.test(value.name) ||
    typeof value.browser_download_url !== 'string' ||
    typeof value.size !== 'number' ||
    value.size <= 0
  ) {
    return [];
  }
  let url: URL;
  try {
    url = new URL(value.browser_download_url);
  } catch {
    throw new UpdateFailure('invalid-response', '发行包下载地址无效，请打开发布页或联系管理员。');
  }
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password) {
    return [];
  }
  return [{ name: value.name, url: url.href, size: value.size }];
}
function candidateOf(
  raw: unknown,
  platform: string,
  arch: string,
  beta: boolean,
  windowsPortable: boolean,
): ReleaseCandidate[] {
  if (typeof raw !== 'object' || raw === null) {
    return [];
  }
  const value = raw as Record<string, unknown>;
  if (
    value.draft !== false ||
    (!beta && value.prerelease !== false) ||
    typeof value.tag_name !== 'string'
  ) {
    return [];
  }
  try {
    versionOf(value.tag_name);
  } catch {
    return [];
  }
  if (!beta && value.tag_name.split('+')[0]!.includes('-')) {
    return [];
  }
  const assets = Array.isArray(value.assets) ? value.assets.flatMap(assetOf) : [];
  const label = ({ darwin: 'macos', win32: 'windows', linux: 'linux' } as Record<string, string>)[
    platform
  ];
  const suffixes =
    (
      {
        win32: windowsPortable ? ['-portable.zip', '.exe'] : ['.exe', '-portable.zip'],
        darwin: ['.dmg'],
        linux: ['.AppImage'],
      } as Record<string, string[]>
    )[platform] ?? [];
  const asset = suffixes
    .map((suffix) =>
      assets.find((one) => one.name.includes(`-${label}-${arch}`) && one.name.endsWith(suffix)),
    )
    .find((one) => one !== undefined);
  const publishedAt = typeof value.published_at === 'string' ? Date.parse(value.published_at) : NaN;
  return [
    {
      tag: value.tag_name,
      version: value.tag_name.replace(/^v/, ''),
      notes: typeof value.body === 'string' ? value.body.slice(0, 65536) : '',
      publishedAt: Number.isFinite(publishedAt) ? publishedAt : undefined,
      asset,
      checksums: assets.find((one) => one.name === 'SHA256SUMS.txt'),
      hasUpdater: assets.some((one) => one.name === 'latest.json'),
    },
  ];
}
export function selectRelease(
  raw: unknown,
  platform: string,
  arch: string,
  beta: boolean,
  windowsPortable = false,
): ReleaseCandidate | undefined {
  if (!Array.isArray(raw)) {
    throw new Error('更新服务器返回无效数据，请稍后重试。');
  }
  return raw
    .flatMap((one) => candidateOf(one, platform, arch, beta, windowsPortable))
    .sort((a, b) => compareVersions(b.version, a.version))[0];
}
export function checksumFor(text: string, name: string): string {
  const matches = text
    .split(/\r?\n/)
    .map((line) => /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line))
    .filter((one) => one?.[2] === name);
  if (matches.length !== 1) {
    throw new UpdateFailure('verification', '发行包缺少唯一的 SHA256 校验值，请重新检查更新。');
  }
  return matches[0]![1]!.toLowerCase();
}
