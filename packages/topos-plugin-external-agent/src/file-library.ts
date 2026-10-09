/**
 * 外部 Agent 产出文件的**入库半边**：经插件间 control 调用（G3 / U10）交给资料库插件。
 *
 * 认领（哪些文件够得着、多大算超限、读不读得到）是本插件的事；版本事务（同源去重、按
 * 来源路径串版本链、补发取代帧）归资料库插件。帧由对方造好随结果返回，本插件原样记录、
 * 原样上线，不认识它们的形状。
 *
 * 资料库插件是**可选依赖**：它没装、被停用或正在换代时，调用一律以
 * `ExternalFileLibraryUnavailableError` 失败，任务照常进行，只是文件不入库——宿主把它
 * 降级成一条说得出下一步的提示（`preview.seam` 那条「明确降级」样板）。
 */
import type { AgentEvent } from '@topos/core/protocol';
import type { PluginPeerAccess } from '@topos/plugin-node-api';

/** 资料库插件的 id。清单 `capability.dependencies` 里以可选依赖声明，未声明即 fail-closed。 */
export const FILE_LIBRARY_PLUGIN_ID = '@topos/plugin-artifact';

/** 写进溯源 `origin.tool` 的来源名：恢复版本链时只认本插件产出的那几条。 */
export const EXTERNAL_FILE_SOURCE = 'external_agent';

const PEER_REJECTIONS = new Set(['PLUGIN_PEER_UNDECLARED', 'PLUGIN_PEER_UNAVAILABLE']);

/** 资料库这一侧当前够不着。**独立成类**：提示文案按它分流，而不是匹配错误正文。 */
export class ExternalFileLibraryUnavailableError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('资料库当前不可用，文件未入库。', options);
    this.name = 'ExternalFileLibraryUnavailableError';
  }
}

export interface ExternalFilePublishInput {
  readonly workspaceId: string;
  readonly sessionId: string;
  /** 产出它的那一轮（instructionId）。 */
  readonly runId: string;
  readonly name: string;
  /** realpath 之后的来源路径：版本链按它串。 */
  readonly sourcePath: string;
  readonly content: Uint8Array;
  readonly workItemId?: string | undefined;
}

export interface ExternalFilePublished {
  readonly id: string;
  readonly supersedes?: string | undefined;
  /** 原样记录、原样上线的帧。 */
  readonly frames: readonly AgentEvent[];
}

export interface ExternalFileLibrary {
  publish(input: ExternalFilePublishInput): Promise<ExternalFilePublished>;
  /** 资料库里本插件产出、而会话日志里还没有的取代帧。 */
  restoreVersions(input: {
    readonly workspaceId: string;
    readonly sessionId: string;
    readonly recorded: readonly AgentEvent[];
  }): Promise<readonly AgentEvent[]>;
  /** 按标识取一份资料库文件的字节，超过 `maxBytes` 即拒绝。 */
  fetchReference(input: {
    readonly workspaceId: string;
    readonly id: string;
    readonly maxBytes: number;
  }): Promise<{ readonly name: string; readonly content: Uint8Array }>;
}

function codeOf(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { readonly code: unknown }).code)
    : undefined;
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

function framesOf(value: unknown): readonly AgentEvent[] {
  const frames = recordOf(value).frames;
  return Array.isArray(frames)
    ? frames.filter((frame): frame is AgentEvent => typeof recordOf(frame).type === 'string')
    : [];
}

/** 按资料库插件的 control 契约建一份入库端口；`peers` 缺席即整块不可用。 */
export function createExternalFileLibrary(
  peers: PluginPeerAccess | undefined,
): ExternalFileLibrary {
  async function call(method: string, params: Readonly<Record<string, unknown>>) {
    if (peers === undefined) {
      throw new ExternalFileLibraryUnavailableError();
    }
    try {
      return await peers.call(FILE_LIBRARY_PLUGIN_ID, method, params);
    } catch (error) {
      if (PEER_REJECTIONS.has(codeOf(error) ?? '')) {
        throw new ExternalFileLibraryUnavailableError({ cause: error });
      }
      throw error;
    }
  }
  const library: ExternalFileLibrary = {
    async publish(input: ExternalFilePublishInput): Promise<ExternalFilePublished> {
      const result = recordOf(
        await call('library.publish-file', {
          workspaceId: input.workspaceId,
          sessionId: input.sessionId,
          runId: input.runId,
          name: input.name,
          sourcePath: input.sourcePath,
          tool: EXTERNAL_FILE_SOURCE,
          content: Buffer.from(input.content).toString('base64'),
          ...(input.workItemId === undefined ? {} : { workItemId: input.workItemId }),
        }),
      );
      if (typeof result.id !== 'string') {
        throw new Error('资料库返回的入库结果不完整。');
      }
      return {
        id: result.id,
        ...(typeof result.supersedes === 'string' ? { supersedes: result.supersedes } : {}),
        frames: framesOf(result),
      };
    },
    async restoreVersions(input) {
      return framesOf(
        await call('library.restore-versions', {
          workspaceId: input.workspaceId,
          sessionId: input.sessionId,
          tool: EXTERNAL_FILE_SOURCE,
          recorded: [...input.recorded],
        }),
      );
    },
    async fetchReference(input) {
      const result = recordOf(
        await call('library.fetch-reference', {
          workspaceId: input.workspaceId,
          id: input.id,
          maxBytes: input.maxBytes,
        }),
      );
      if (typeof result.name !== 'string' || typeof result.content !== 'string') {
        throw new Error('资料库返回的文件内容不完整。');
      }
      return { name: result.name, content: Buffer.from(result.content, 'base64') };
    },
  };
  return Object.freeze(library);
}
