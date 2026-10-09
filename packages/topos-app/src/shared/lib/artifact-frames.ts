/**
 * 资料库插件两种命名空间帧的**过渡读法**（硬切 C3a）。
 *
 * 平台协议不再声明产物事件：发布与取代改由插件 owner 以 `plugin.<pluginKey>.<local>`
 * 帧发出。转录的产物行、改前改后与资料库实时补行仍是 C3b / C3c 才迁走的界面，本片
 * 只把输入换成新帧、视觉一字不动。**C3b 换成通用 `files` 正文块之后删除本文件**——
 * 平台包里点名插件的只剩这一处与资料库页。
 */
import { pluginEventType } from '@topos/plugin-contract';

const OWNER_PLUGIN_ID = '@topos/plugin-artifact';

export const PUBLISHED_FRAME_TYPE = pluginEventType(OWNER_PLUGIN_ID, 'published');
export const SUPERSEDED_FRAME_TYPE = pluginEventType(OWNER_PLUGIN_ID, 'superseded');

/** 发布帧里那份文件视图。字段一律防御性读取：线上来的东西不可信。 */
export interface PublishedFileView {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly mediaType: string;
  readonly bytes: number;
  readonly digest: string;
  readonly createdAt: number;
  readonly labels: readonly string[];
  readonly origin: { readonly runId: string };
  readonly locator: string;
}

export type FileFrame =
  | { readonly kind: 'published'; readonly file: Readonly<Record<string, unknown>> }
  | { readonly kind: 'superseded'; readonly id: string; readonly by: string };

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

/** 认回这两种帧；别的一律 `undefined`，交回通用路径。 */
export function fileFrameOf(event: {
  readonly type: string;
  readonly unknownType?: unknown;
  readonly payload?: unknown;
}): FileFrame | undefined {
  if (event.type !== '$unknown') {
    return undefined;
  }
  const payload = recordOf(event.payload);
  if (event.unknownType === PUBLISHED_FRAME_TYPE) {
    const file = recordOf(payload?.artifact);
    return file === undefined ? undefined : { kind: 'published', file };
  }
  if (event.unknownType === SUPERSEDED_FRAME_TYPE) {
    return typeof payload?.id === 'string' && typeof payload.by === 'string'
      ? { kind: 'superseded', id: payload.id, by: payload.by }
      : undefined;
  }
  return undefined;
}
