/**
 * 供其它插件经插件间 control 调用（G3 / U10）把外部文件收进资料库的三个操作（硬切 C3a）。
 *
 * 调用方（例如外部 Agent）负责**认领**：哪些文件够得着、多大算超限、读不读得到；本模块
 * 只负责**版本事务**——同源去重、按来源路径串版本链、补发取代帧、按标识交付字节。帧由
 * 本插件造好随结果返回，调用方原样记录，不认识帧的形状。
 *
 * 内容以 base64 往返：control 的入参与结果必须是可序列化的 JSON（宿主 RPC 同样能到达
 * 这几个方法），与 `library.retrieve` 的取回契约一致。
 */
import { ControlError, requiredString } from '@topos/core/plugin-control';
import type { AgentEvent } from '@topos/core/protocol';
import type { PluginControlContext } from '@topos/plugin-node-api';

import {
  artifactFrameOf,
  artifactPublishedEvent,
  artifactSupersededEvent,
} from '../artifact/view.js';
import type { Artifact } from '../artifact/types.js';
import type { ArtifactLibrary } from '../library/library.js';
import { libraryForControl, requiredId, workspaceIdOf } from './library-query.js';

export const ARTIFACT_FILE_CONTROL_METHODS = [
  'library.publish-file',
  'library.restore-versions',
  'library.fetch-reference',
] as const;

export interface PublishedFileResult {
  readonly id: string;
  readonly supersedes?: string;
  /** 调用方应原样记录、原样上线的帧（发布帧在前，取代帧在后）。 */
  readonly frames: readonly AgentEvent[];
}

function optionalString(params: Record<string, unknown>, field: string): string | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value === '') {
    throw new ControlError('INVALID_PARAMS', `${field} 必须是非空字符串。`, { rpcCode: -32602 });
  }
  return value;
}

function contentOf(params: Record<string, unknown>): Buffer {
  const encoded = params.content;
  if (typeof encoded !== 'string') {
    throw new ControlError('INVALID_PARAMS', 'content 必须是 base64 字符串。', {
      rpcCode: -32602,
    });
  }
  return Buffer.from(encoded, 'base64');
}

function positiveLimit(params: Record<string, unknown>): number {
  const value = params.maxBytes;
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new ControlError('INVALID_PARAMS', 'maxBytes 必须是正整数。', { rpcCode: -32602 });
  }
  return value;
}

function framesOf(artifact: Artifact, published: AgentEvent) {
  return artifact.supersedes === undefined
    ? [published]
    : [published, artifactSupersededEvent(artifact.supersedes, artifact)];
}

/** 同一来源路径、同一轮、同一份字节：复用已有那一件，不新增版本。 */
async function reusable(
  library: ArtifactLibrary,
  previous: Awaited<ReturnType<ArtifactLibrary['search']>>[number] | undefined,
  runId: string,
  content: Buffer,
): Promise<PublishedFileResult | undefined> {
  if (
    previous === undefined ||
    previous.artifact.origin.runId !== runId ||
    previous.artifact.bytes !== content.length
  ) {
    return undefined;
  }
  const stored = await library.fetch(previous.artifact.id).catch(() => undefined);
  if (stored === undefined || !Buffer.from(stored).equals(content)) {
    return undefined;
  }
  const { id, supersedes } = previous.artifact;
  return {
    id,
    ...(supersedes === undefined ? {} : { supersedes }),
    frames: framesOf(previous.artifact, artifactPublishedEvent(previous.artifact)),
  };
}

async function publishFile(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<PublishedFileResult> {
  const library = libraryForControl(context, workspaceIdOf(context, params));
  const sessionId = requiredString(params, 'sessionId');
  const runId = requiredString(params, 'runId');
  const sourcePath = requiredString(params, 'sourcePath');
  const tool = optionalString(params, 'tool');
  const workItemId = optionalString(params, 'workItemId');
  const content = contentOf(params);
  const previous = (await library.search({ sessionId })).find(
    (entry) => entry.artifact.origin.sourcePath === sourcePath && entry.status !== 'cleaned',
  );
  const reused = await reusable(library, previous, runId, content);
  if (reused !== undefined) {
    return reused;
  }
  const artifact = await library.publish({
    name: requiredString(params, 'name'),
    content,
    origin: {
      sessionId,
      runId,
      via: 'publish',
      sourcePath,
      ...(tool === undefined ? {} : { tool }),
      ...(workItemId === undefined ? {} : { workItemId }),
    },
    ...(previous === undefined ? {} : { supersedes: previous.artifact.id }),
  });
  return {
    id: artifact.id,
    ...(artifact.supersedes === undefined ? {} : { supersedes: artifact.supersedes }),
    frames: framesOf(artifact, artifactPublishedEvent(artifact)),
  };
}

/** 调用方已经记录过的取代边：只认本插件自己的取代帧。 */
function recordedEdges(params: Record<string, unknown>): ReadonlySet<string> {
  const recorded = Array.isArray(params.recorded) ? (params.recorded as unknown[]) : [];
  const edges = new Set<string>();
  for (const event of recorded) {
    if (typeof event !== 'object' || event === null) {
      continue;
    }
    const frame = artifactFrameOf(event as AgentEvent);
    if (frame?.kind === 'superseded') {
      edges.add(`${frame.id}:${frame.by}`);
    }
  }
  return edges;
}

/** 某个来源（`origin.tool`）产出的版本链里，调用方日志还没有的那些取代帧。 */
async function restoreVersions(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<{ readonly frames: readonly AgentEvent[] }> {
  const library = libraryForControl(context, workspaceIdOf(context, params));
  const tool = requiredString(params, 'tool');
  const known = recordedEdges(params);
  const entries = await library.search({
    sessionId: requiredString(params, 'sessionId'),
    includeHistory: true,
  });
  const frames = entries.flatMap(({ artifact }) => {
    const previous = artifact.supersedes;
    return artifact.origin.tool === tool &&
      previous !== undefined &&
      !known.has(`${previous}:${artifact.id}`)
      ? [artifactSupersededEvent(previous, artifact)]
      : [];
  });
  return { frames };
}

/** 按标识交付一份资料库文件的字节；不可用与超限都给出说得出下一步的错误。 */
async function fetchReference(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<{ readonly name: string; readonly content: string }> {
  const library = libraryForControl(context, workspaceIdOf(context, params));
  const id = requiredId(params);
  const maxBytes = positiveLimit(params);
  const found = await library.get(id);
  if (found.kind !== 'available') {
    throw new ControlError(
      'LIBRARY_REFERENCE_UNAVAILABLE',
      '引用的文件已不可用，请在资料库中确认或重新上传。',
    );
  }
  if (found.entry.artifact.bytes > maxBytes) {
    throw new ControlError(
      'LIBRARY_REFERENCE_TOO_LARGE',
      '引用文件超过本次交付的大小上限，请缩小文件或提供明确的文件路径。',
    );
  }
  const bytes = await library.fetch(id);
  if (bytes.length > maxBytes) {
    throw new ControlError(
      'LIBRARY_REFERENCE_TOO_LARGE',
      '引用文件超过本次交付的大小上限，无法交付。',
    );
  }
  return { name: found.entry.artifact.name, content: Buffer.from(bytes).toString('base64') };
}

export async function handleArtifactFileControl(
  context: PluginControlContext,
  method: (typeof ARTIFACT_FILE_CONTROL_METHODS)[number],
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === 'library.publish-file') {
    return publishFile(context, params);
  }
  if (method === 'library.restore-versions') {
    return restoreVersions(context, params);
  }
  return fetchReference(context, params);
}

export function isArtifactFileControlMethod(
  method: string,
): method is (typeof ARTIFACT_FILE_CONTROL_METHODS)[number] {
  return (ARTIFACT_FILE_CONTROL_METHODS as readonly string[]).includes(method);
}
