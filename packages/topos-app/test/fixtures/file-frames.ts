/**
 * 文件块（U14，硬切 C3b）帧的用例夹具。
 *
 * owner 是一个合成插件：App 不认识任何文件来源，只认命名空间帧里通用 `files` 文件块，
 * 所以用例也不该写出真实插件的名字。`*FileFrame` 是解码后的形状（经逃生舱进转录）；
 * 信封里的原始帧要先过 `serverFrameOf` 解码，那一侧用 `publishedFileWireEvent`。
 */
import { pluginEventType } from '@topos/plugin-contract';

export const FILE_OWNER = '@fixture/files';
export const PUBLISHED_FILE_TYPE = pluginEventType(FILE_OWNER, 'published');
export const SUPERSEDED_FILE_TYPE = pluginEventType(FILE_OWNER, 'superseded');

/** 类型别名而不是接口：既能当 `AgentEvent` 用，也能当各用例里的 `Record<string, unknown>` 用。 */
type FileFrameEvent = {
  readonly type: '$unknown';
  readonly unknownType: string;
  readonly payload: Readonly<Record<string, unknown>>;
};

interface FileLike {
  readonly id: string;
  readonly name?: string;
  readonly bytes?: number;
  readonly mediaType?: string;
  readonly locator?: string;
}

/** 一份文件在文件块里的那一格（owner 逐字段挑，与真实 owner 同形）。 */
export function displayFileOf(file: unknown, replaces?: string): Record<string, unknown> {
  const one = file as FileLike;
  return {
    id: one.id,
    name: one.name ?? one.id,
    ...(one.bytes === undefined ? {} : { bytes: one.bytes }),
    ...(one.mediaType === undefined || one.mediaType === '' ? {} : { mediaType: one.mediaType }),
    ...(one.locator === undefined ? {} : { locator: one.locator }),
    ...(replaces === undefined ? {} : { replaces }),
  };
}

function filesPayload(type: string, title: string, file: Record<string, unknown>) {
  return { type, display: { title, blocks: [{ kind: 'files', files: [file] }] } };
}

export function publishedFileFrame(file: unknown, type = PUBLISHED_FILE_TYPE): FileFrameEvent {
  return {
    type: '$unknown',
    unknownType: type,
    payload: filesPayload(type, '已发布文件', displayFileOf(file)),
  };
}

/** 取代帧：文件块里是取代者 `by` 那一份，`replaces` 指向旧版。 */
export function supersededFileFrame(
  id: string,
  by: unknown,
  type = SUPERSEDED_FILE_TYPE,
): FileFrameEvent {
  return {
    type: '$unknown',
    unknownType: type,
    payload: filesPayload(type, '已更新文件', displayFileOf(by, id)),
  };
}

/** 线上形状（未解码）：信封里的原始帧走 `serverFrameOf` 解码时用这一份。 */
export function publishedFileWireEvent(file: unknown): Readonly<Record<string, unknown>> {
  return filesPayload(PUBLISHED_FILE_TYPE, '已发布文件', displayFileOf(file));
}

/**
 * 资料库插件发布帧的**原样**形状（带 owner 自己那格 `artifact`）。只给资料库页的实时补行
 * （C3c 才迁走的过渡读法）用；转录用例一律用上面那几个通用文件块夹具。
 */
const LIBRARY_OWNER_PUBLISHED = pluginEventType('@topos/plugin-artifact', 'published');

export function libraryOwnerPublishedFrame(artifact: unknown): FileFrameEvent {
  return {
    type: '$unknown',
    unknownType: LIBRARY_OWNER_PUBLISHED,
    payload: {
      ...filesPayload(LIBRARY_OWNER_PUBLISHED, '已发布产物', displayFileOf(artifact)),
      artifact,
    },
  };
}

export function libraryOwnerPublishedWireEvent(
  artifact: unknown,
): Readonly<Record<string, unknown>> {
  return libraryOwnerPublishedFrame(artifact).payload;
}
