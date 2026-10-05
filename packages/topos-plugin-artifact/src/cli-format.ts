import type { ArtifactEntry } from './library/records.js';
import type { UserArtifactEntry } from './user-library.js';

export const ARTIFACT_GET_COMMAND = 'topos artifact get';
export const EMPTY_LIST_HINT = '本工作区的资料库里还没有产物。';
export const EMPTY_SEARCH_HINT = '没有匹配的产物。';

export function artifactGetCommand(id: string, out = '.'): string {
  return `${ARTIFACT_GET_COMMAND} ${id} -o ${out}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '大小未知';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return unit === 0 ? `${value} ${units[0]}` : `${value.toFixed(1)} ${units[unit]}`;
}

export function artifactHeadline(name: string, bytes: number): string {
  return `${name}  ${formatBytes(bytes)}`;
}

export function supersededText(id: string, by: string): string {
  return `产物 ${by} 取代了 ${id}（资料库默认只列每条链的最新一环，旧版本仍可按标识查看）`;
}

export function excerptLines(excerpt: string | undefined, limit: number): readonly string[] {
  if (excerpt === undefined || excerpt === '') {
    return [];
  }
  const lines = excerpt.split(/\r?\n/);
  while (lines.length > 0 && (lines.at(-1) ?? '').trim() === '') {
    lines.pop();
  }
  return lines.slice(0, limit);
}

export function artifactLine(entry: ArtifactEntry): string {
  const artifact = entry.artifact;
  const labels = artifact.labels.length === 0 ? '' : `  [${artifact.labels.join(' ')}]`;
  const status =
    `${entry.status === 'cleaned' ? '  (已过期清理)' : ''}` +
    `${entry.superseded ? '  (已被取代)' : ''}` +
    `${entry.pinned ? '  (已标记保留)' : ''}`;
  return (
    `${artifact.id}  ${artifact.name}  ${artifact.kind}  ${formatBytes(artifact.bytes)}  ` +
    `${new Date(artifact.createdAt).toISOString()}  run=${artifact.origin.runId}` +
    `${labels}${status}`
  );
}

export function userArtifactLine(entry: UserArtifactEntry): string {
  return `[${entry.workspaceId}] ${artifactLine(entry)}`;
}

const VIA_TEXT: Readonly<Record<string, string>> = {
  'output-dir': '约定输出目录收录',
  publish: '显式发布（artifact_publish）',
  recovered: '索引重建时从对象库抢救所得（名称与溯源已不可考）',
};

export interface ArtifactDetailInput {
  readonly entry: ArtifactEntry;
  readonly excerpt: string | undefined;
  readonly cleaned: string | undefined;
}

export function artifactDetail(input: ArtifactDetailInput): readonly string[] {
  const { artifact } = input.entry;
  const lines = [
    `产物 ${artifact.id}`,
    `  名称      ${artifact.name}`,
    `  分类      ${artifact.kind} · ${artifact.mediaType}`,
    `  大小      ${formatBytes(artifact.bytes)}`,
    `  摘要      ${artifact.digest}`,
    `  定位符    ${artifact.locator}`,
    `  产生方式  ${VIA_TEXT[artifact.origin.via] ?? artifact.origin.via}`,
    `  来源      会话 ${artifact.origin.sessionId} · 运行 ${artifact.origin.runId}`,
    `  时间      ${new Date(artifact.createdAt).toISOString()}`,
  ];
  if (artifact.labels.length > 0) {
    lines.push(`  标签      ${artifact.labels.join(' ')}`);
  }
  if (artifact.description !== undefined) {
    lines.push(`  说明      ${artifact.description}`);
  }
  if (artifact.supersedes !== undefined) {
    lines.push(`  取代了    ${artifact.supersedes}`);
  }
  const excerpt = excerptLines(input.excerpt, Number.MAX_SAFE_INTEGER);
  if (excerpt.length > 0) {
    lines.push('  摘录', ...excerpt.map((line) => `    ${line}`));
  }
  lines.push(
    input.cleaned === undefined
      ? `  取回      ${artifactGetCommand(artifact.id)}`
      : `  状态      ${input.cleaned}`,
  );
  return lines;
}
