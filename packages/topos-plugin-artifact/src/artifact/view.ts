/**
 * 产物 → 线上视图与本插件的两种命名空间帧（`topos-artifacts` design D8；硬切 C3a）。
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
import {
  unknownAgentEvent,
  type AgentEvent,
  type DisplayFile,
  type UnknownAgentEvent,
} from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import { ARTIFACT_PLUGIN_ID } from '../identity.js';
import { formatBytes } from './format.js';
import type { Artifact, ArtifactId } from './types.js';

/**
 * 预览摘要在线上的形态。三项都可缺。
 *
 * `thumbnail` 与 `locator` 一样是**不透明定位符**，不是地址：把它换成 `<img src>` 能用的
 * 东西是宿主的职责。给出 URL 就等于假定取回一定经 HTTP，而命令行那一端根本没有
 * HTTP——它把定位符解析成本地路径。
 */
export interface ArtifactPreviewView {
  readonly thumbnail?: string;
  readonly excerpt?: string;
  readonly pages?: number;
  readonly resource?: {
    readonly locator: string;
    readonly mediaType: string;
  };
}

/**
 * 产物在线上的形态（`topos-artifacts` design D8）。形状归本插件所有：硬切 C3a 之后平台
 * 协议不再声明它，平台只按 `plugin.<pluginKey>.<local>` 命名空间与通用 `display` 搬运。
 *
 * `kind` 刻意是**不透明字符串**而不是枚举：粗分类的取值集合归本模块所有，接收方认不出
 * 显示个通用图标即可。
 */
export interface ArtifactView {
  /** 不透明标识。**不得从中解析出名称、路径或时间。** */
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly mediaType: string;
  readonly bytes: number;
  /** 内容摘要，供完整性校验与去重判断。 */
  readonly digest: string;
  readonly createdAt: number;
  readonly labels: readonly string[];
  /** 溯源。会话标识不在其列：事件流本身已经属于某次会话。 */
  readonly origin: {
    readonly runId: string;
    readonly workItemId?: string;
    readonly tool?: string;
  };
  /** 不透明定位符。**宿主负责把它转成本端可用的取回方式。** */
  readonly locator: string;
  readonly preview?: ArtifactPreviewView;
}

/** 「一件产物已发布」的线上类型：`plugin.<pluginKey>.published`。 */
export const ARTIFACT_PUBLISHED_EVENT = pluginEventType(ARTIFACT_PLUGIN_ID, 'published');
/** 「一件产物被另一件取代」的线上类型：`plugin.<pluginKey>.superseded`。 */
export const ARTIFACT_SUPERSEDED_EVENT = pluginEventType(ARTIFACT_PLUGIN_ID, 'superseded');

/**
 * 帧上给平台看的那一格：通用呈现描述，正文只有一个 `files` 文件块（U14，硬切 C3b）。
 * 平台（转录的文件区、命令行）只读这一格，不认识本插件的其余字段。
 */
export interface ArtifactFilesDisplay {
  readonly title: string;
  readonly blocks: readonly [{ readonly kind: 'files'; readonly files: readonly [DisplayFile] }];
}

/** 发布帧的载荷。`display` / `message` 是平台通用渲染读的那两格，其余字段归本插件。 */
export interface ArtifactPublishedPayload {
  readonly type: typeof ARTIFACT_PUBLISHED_EVENT;
  readonly artifact: ArtifactView;
  readonly display: ArtifactFilesDisplay;
  readonly message: string;
}

/**
 * 取代帧的载荷。`id` / `by` 归本插件（资料库实时补行、版本恢复认它们）；`display` 里那份
 * 文件是**取代者**本身、带 `replaces`，平台据此把旧版那一行标成已取代。
 */
export interface ArtifactSupersededPayload {
  readonly type: typeof ARTIFACT_SUPERSEDED_EVENT;
  readonly id: string;
  readonly by: string;
  readonly display: ArtifactFilesDisplay;
  readonly message: string;
}

/**
 * 提供方交出来的摘要形状。
 *
 * 比协议视图**宽一档**：这三项在提供方那边允许显式写成 `undefined`（预览接缝的
 * `FilePreview` 就是那个形状），而线上格式里"没有这一项"和"这一项是 undefined"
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

/** 发布帧上那一行给人看的话：名称与大小。 */
function publishedSummaryOf(view: ArtifactView): string {
  return `${view.name} · ${formatBytes(view.bytes)}`;
}

/**
 * 一件产物在通用文件块里的那一份。**逐字段挑**，与视图同一条理由；定位符照旧是不透明的。
 * 名称与大小放在文件里而不是描述的摘要上：命令行按文件块逐份打「名称 · 大小」。
 */
function displayFileOf(view: ArtifactView, replaces?: string): DisplayFile {
  return {
    id: view.id,
    name: view.name,
    bytes: view.bytes,
    mediaType: view.mediaType,
    locator: view.locator,
    ...(replaces === undefined ? {} : { replaces }),
  };
}

function filesDisplayOf(title: string, file: DisplayFile): ArtifactFilesDisplay {
  return { title, blocks: [{ kind: 'files', files: [file] }] };
}

/**
 * 发布帧。**只是一条 agent 事件**（跑完就散），不进会话日志，也从不进模型请求——
 * 因此没有 `modelProjection` 要封存；给人看的部分以通用 `display` 内联在帧上，平台
 * （命令行、诊断）只读这一格，不认识本插件的其余字段。
 */
export function artifactPublishedEvent(
  artifact: Artifact,
  preview?: ArtifactPreviewInput | undefined,
): UnknownAgentEvent {
  const view = artifactViewOf(artifact, preview);
  const summary = publishedSummaryOf(view);
  const payload: ArtifactPublishedPayload = {
    type: ARTIFACT_PUBLISHED_EVENT,
    artifact: view,
    display: filesDisplayOf('已发布产物', displayFileOf(view)),
    message: `已发布产物：${summary}`,
  };
  return unknownAgentEvent(ARTIFACT_PUBLISHED_EVENT, payload);
}

/**
 * 取代帧。本插件自己的两格只有两个标识（两端的元数据早已随发布帧发过）；给平台看的
 * 那一格是取代者的完整文件、带 `replaces: id`——同一 owner 的同一文件标识后到者整条
 * 替换先到者，所以只有这条帧（例如版本恢复补发的）也画得出取代者那一行。
 */
export function artifactSupersededEvent(id: ArtifactId, by: Artifact): UnknownAgentEvent {
  const view = artifactViewOf(by);
  const payload: ArtifactSupersededPayload = {
    type: ARTIFACT_SUPERSEDED_EVENT,
    id,
    by: by.id,
    display: filesDisplayOf('已更新产物', displayFileOf(view, id)),
    message: supersededMessageOf(id, by.id),
  };
  return unknownAgentEvent(ARTIFACT_SUPERSEDED_EVENT, payload);
}

/** 取代那一行的话。 */
export function supersededMessageOf(id: string, by: string): string {
  return `产物 ${by} 取代了 ${id}（资料库默认只列每条链的最新一环，旧版本仍可按标识查看）`;
}

/** 本插件自己的两种帧，解码后的形状。 */
export type ArtifactFrame =
  | { readonly kind: 'published'; readonly artifact: ArtifactView }
  | { readonly kind: 'superseded'; readonly id: string; readonly by: string };

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

/**
 * 认回本插件的帧。线上来的东西一律不可信：类型不对、字段缺失都返回 `undefined`。
 * 发布帧只校验标识这一格——其余字段由读它的那一端各自防御。
 */
export function artifactFrameOf(event: AgentEvent): ArtifactFrame | undefined {
  if (event.type !== '$unknown') {
    return undefined;
  }
  const payload = recordOf(event.payload);
  if (event.unknownType === ARTIFACT_PUBLISHED_EVENT) {
    const artifact = recordOf(payload?.artifact);
    return typeof artifact?.id === 'string'
      ? { kind: 'published', artifact: artifact as unknown as ArtifactView }
      : undefined;
  }
  if (event.unknownType === ARTIFACT_SUPERSEDED_EVENT) {
    return typeof payload?.id === 'string' && typeof payload.by === 'string'
      ? { kind: 'superseded', id: payload.id, by: payload.by }
      : undefined;
  }
  return undefined;
}
