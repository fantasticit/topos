/**
 * 产物 → 协议视图（`topos-artifacts` design D8）。
 *
 * 两条硬约束，本文件的全部存在理由：
 *
 *  1. **线上没有下载地址，只有不透明定位符。** 授权属于宿主：Web 宿主把定位符换成
 *     一个带授权的端点，命令行把它解析成本地路径。协议一旦写进 URL，就同时假定了
 *     「存在 HTTP」「授权已经做完」「这个地址此刻有效」三件事——而事件是会被落进
 *     日志、隔天回放的，那时三件里一件都不成立。
 *  2. **逐字段挑，不是整体转发。** `{ ...artifact }` 看起来等价，但它会把将来加进
 *     `Artifact` 的任何字段自动送上线，包括某天有人顺手加的一个 `sourcePath` 或
 *     `downloadUrl`——而线上格式是冻结的，泄漏出去就收不回来了。挑字段的代价是
 *     新增字段要改两处；那正是想要的：上线是一个需要有人点头的动作。
 */
import type {
  ArtifactPreviewView,
  ArtifactPublishedEvent,
  ArtifactSupersededEvent,
  ArtifactView,
} from '@topos/core/protocol';

import type { Artifact, ArtifactId } from './types.js';

/**
 * 提供方交出来的摘要形状。
 *
 * 比协议视图**宽一档**：这三项在提供方那边允许显式写成 `undefined`（预览接缝的
 * `ArtifactPreview` 就是那个形状），而线上格式里"没有这一项"和"这一项是 undefined"
 * 必须是同一件事——窄化就发生在下面那个函数里。入口处放宽、出口处收紧，
 * 好过让每个调用方各自先拼一份干净对象出来。
 */
export interface ArtifactPreviewInput {
  readonly thumbnail?: string | undefined;
  readonly excerpt?: string | undefined;
  readonly pages?: number | undefined;
  readonly resource?: { readonly locator: string; readonly mediaType: string } | undefined;
}

/**
 * 挑出预览里协议认识的三项。
 *
 * 与视图本身同一个理由：提供方是宿主实现的，它多塞的字段没有任何一处会拦——
 * 除了这里。
 */
function previewViewOf(preview: ArtifactPreviewInput | undefined): ArtifactPreviewView | undefined {
  if (preview === undefined) {
    return undefined;
  }
  const view: ArtifactPreviewView = {
    ...(preview.thumbnail === undefined ? {} : { thumbnail: preview.thumbnail }),
    ...(preview.excerpt === undefined ? {} : { excerpt: preview.excerpt }),
    ...(preview.pages === undefined ? {} : { pages: preview.pages }),
    ...(preview.resource === undefined
      ? {}
      : {
          resource: {
            locator: preview.resource.locator,
            mediaType: preview.resource.mediaType,
          },
        }),
  };
  return Object.keys(view).length === 0 ? undefined : view;
}

/**
 * 溯源的线上形态。
 *
 * **不带会话标识**：事件流本身就属于某次会话，重复携带只会制造出"事件说它属于
 * 会话 A、而它正走在会话 B 的流里"这种没人处理得了的形态。
 */
function originViewOf(artifact: Artifact): ArtifactView['origin'] {
  return {
    runId: artifact.origin.runId,
    ...(artifact.origin.workItemId === undefined ? {} : { workItemId: artifact.origin.workItemId }),
    ...(artifact.origin.tool === undefined ? {} : { tool: artifact.origin.tool }),
  };
}

/** 把一件产物投影成线上视图。**逐字段挑**，多余的一律不上线。 */
export function artifactViewOf(
  artifact: Artifact,
  preview?: ArtifactPreviewInput | undefined,
): ArtifactView {
  const previewView = previewViewOf(preview);
  return {
    id: artifact.id,
    name: artifact.name,
    kind: artifact.kind,
    mediaType: artifact.mediaType,
    bytes: artifact.bytes,
    digest: artifact.digest,
    createdAt: artifact.createdAt,
    labels: [...artifact.labels],
    origin: originViewOf(artifact),
    locator: artifact.locator,
    ...(previewView === undefined ? {} : { preview: previewView }),
  };
}

export function artifactPublishedEvent(
  artifact: Artifact,
  preview?: ArtifactPreviewInput | undefined,
): ArtifactPublishedEvent {
  return { type: 'artifact.published', artifact: artifactViewOf(artifact, preview) };
}

/**
 * 取代事件。**只发两个标识**：两端的元数据早已各自随 `artifact.published` 发过，
 * 重发一整份视图只会造出同一件产物的第二份、且可能不一致的元数据。
 */
export function artifactSupersededEvent(id: ArtifactId, by: ArtifactId): ArtifactSupersededEvent {
  return { type: 'artifact.superseded', id, by };
}
