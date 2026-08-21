/**
 * 产物在命令面上的排版。
 *
 * 与 TUI 的产出行分开，是因为**读者不同**：TUI 那一行是给正盯着运行看的人，
 * 一行内容 + 一行可复制的命令；这里是给"回头来找东西"的人，他要能一眼扫过
 * 十几件并挑出一件，因此每件压成一行、字段位置固定、可以直接 `grep`。
 *
 * 共用的只有算式与命令字面量（`render/artifact.ts`）：大小的写法与取回命令的写法
 * 在两处必须一模一样，否则文档里那句"照着复制"在其中一处就是错的。
 */
import type { ArtifactEntry } from '@topos/plugin-artifact';

import { artifactGetCommand, excerptLines, formatBytes } from '../render/artifact.js';

/** 空结果必须说出口：回一片空白，用户只会以为命令坏了并再敲一遍。 */
export const EMPTY_LIST_HINT =
  '本工作区的资料库里还没有产物。产物有两种来源：模型调用 artifact_publish 交付（这是主路），或它用别的工具把文件落进了工作区的交付目录（轮次结束时被兜底收录）。';

export const EMPTY_SEARCH_HINT = '没有匹配的产物。';

function statusMark(entry: ArtifactEntry): string {
  // 三个标记各自成一格：**「已清理」不是「已被取代」**，前者是内容没了，
  // 后者是还在、只是不再是最新的那一环。合并成一个"不可用"会让人放弃一件还能取回的东西。
  return (
    `${entry.status === 'cleaned' ? '  (已过期清理)' : ''}` +
    `${entry.superseded ? '  (已被取代)' : ''}` +
    `${entry.pinned ? '  (已标记保留)' : ''}`
  );
}

/** 一件产物压成一行。字段间用两个空格，位置固定——它是要被 `grep` 与肉眼扫过的。 */
export function artifactLine(entry: ArtifactEntry): string {
  const artifact = entry.artifact;
  const labels = artifact.labels.length === 0 ? '' : `  [${artifact.labels.join(' ')}]`;
  return (
    `${artifact.id}  ${artifact.name}  ${artifact.kind}  ${formatBytes(artifact.bytes)}  ` +
    `${new Date(artifact.createdAt).toISOString()}  run=${artifact.origin.runId}` +
    `${labels}${statusMark(entry)}`
  );
}

const VIA_TEXT: Readonly<Record<string, string>> = {
  'output-dir': '约定输出目录收录',
  publish: '显式发布（artifact_publish）',
  recovered: '索引重建时从对象库抢救所得（名称与溯源已不可考）',
};

/** 详情里的摘录段。**没有摘录不是缺陷**：本部署可能压根没接能处理这个格式的提供方。 */
function excerptBlock(excerpt: string | undefined): readonly string[] {
  // 详情不设行数上限：它就是"我要看清这是什么"那一屏，而摘录本身已经由
  // 预览提供方按自己的上限截过了。
  const lines = excerptLines(excerpt, Number.MAX_SAFE_INTEGER);
  return lines.length === 0 ? [] : ['  摘录', ...lines.map((line) => `    ${line}`)];
}

export interface ArtifactDetailInput {
  readonly entry: ArtifactEntry;
  readonly excerpt: string | undefined;
  /** 已清理时的那句解释，直接来自资料库——**措辞不在这里另写一份**。 */
  readonly cleaned: string | undefined;
}

/**
 * 一件产物的详情。
 *
 * 取回命令排在**末尾且单独一行**：它是这一屏里唯一要被整行复制走的东西。
 * 已清理时不给取回命令——给了等于教用户去跑一条注定失败的命令。
 */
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
  lines.push(...excerptBlock(input.excerpt));
  if (input.cleaned === undefined) {
    lines.push(`  取回      ${artifactGetCommand(artifact.id)}`);
  } else {
    lines.push(`  状态      ${input.cleaned}`);
  }
  return lines;
}
