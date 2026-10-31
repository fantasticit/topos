/**
 * 生成的图**交给资料库**，让它出现在那一轮的「本轮产物」里（用户裁决 2026-10-30，
 * `topos-assistant-process-summary` design 裁决 6）。
 *
 * 「本轮产物」只有一个数据来源：带 `files` 文件块的展示帧（实时）与文件来源按会话列举的
 * 条目（回放）。本仓唯一的文件来源是资料库插件，取原件、缩略图、在文件管理器中定位都
 * 由它的 control 承担。所以这里不自造文件块（造了也取不到内容），而是经插件间 control
 * 调用（G3 / U10）把字节交给它的 `library.publish-file`——外部 Agent 入库走的是同一条口子。
 * 版本事务（同源去重、按来源路径串版本链）归资料库，帧由它造好随结果返回，本包原样上线。
 *
 * 资料库是**可选依赖**：没装、被停用或正在换代时调用以 `ImageLibraryUnavailableError` 失败，
 * 由调用方静默降级为「只有结果卡」，图照样落盘、工具照样成功。**缺席只认平台的两种对等调用
 * 拒绝**（与外部 Agent 入库那一处同一判据）：资料库自己拒收（契约改了、参数不合）原样抛出，
 * 由调用方留下可排障的信号——两者混成一条降级路径，契约断了的那天与「没装」长得一模一样。
 */
import type { AgentEvent } from '@topos/core';
import type { PluginPeerAccess } from '@topos/plugin-node-api';

import { IMAGE_GENERATION_TOOL_NAME } from './types.js';

/** 资料库插件的 id。清单 `capability.dependencies` 里以可选依赖声明，未声明即被平台拒绝。 */
export const FILE_LIBRARY_PLUGIN_ID = '@topos/plugin-artifact';

const PUBLISH_FILE_METHOD = 'library.publish-file';

/** 平台判定「目标插件此刻够不着」的两种对等调用拒绝码。 */
const PEER_REJECTIONS = new Set(['PLUGIN_PEER_UNDECLARED', 'PLUGIN_PEER_UNAVAILABLE']);

/** 资料库这一侧当前够不着。**独立成类**：调用方按它分流静默降级，而不是匹配错误正文。 */
export class ImageLibraryUnavailableError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('资料库当前不可用，图片未加入本轮产物。', options);
    this.name = 'ImageLibraryUnavailableError';
  }
}

/** 一张已经落盘的图，交付所需的全部。 */
export interface LandedImageFile {
  /** 文件名（扩展名已按实际格式校正）。 */
  readonly name: string;
  /** 工作区内的相对落点，与结果卡上那一个相同。 */
  readonly at: string;
  /** 真实写下去的绝对路径：资料库按它串版本链。 */
  readonly path: string;
  readonly mediaType: string;
  readonly content: Uint8Array;
}

/** 产出它的那一轮。 */
export interface DeliveryOrigin {
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly runId: string;
}

export type ImageDelivery = (file: LandedImageFile) => Promise<readonly AgentEvent[]>;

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

/**
 * 按资料库的 control 契约建一个交付口。缺席翻成 `ImageLibraryUnavailableError`，其余失败
 * 原样抛给调用方。
 */
export function createImageDelivery(
  peers: PluginPeerAccess,
  origin: DeliveryOrigin,
): ImageDelivery {
  return async (file) => {
    let result: unknown;
    try {
      result = await peers.call(FILE_LIBRARY_PLUGIN_ID, PUBLISH_FILE_METHOD, {
        workspaceId: origin.workspaceId,
        sessionId: origin.sessionId,
        runId: origin.runId,
        name: file.name,
        sourcePath: file.path,
        tool: IMAGE_GENERATION_TOOL_NAME,
        content: Buffer.from(file.content).toString('base64'),
      });
    } catch (error) {
      if (PEER_REJECTIONS.has(codeOf(error) ?? '')) {
        throw new ImageLibraryUnavailableError({ cause: error });
      }
      throw error;
    }
    return framesOf(result);
  };
}
