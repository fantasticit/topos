/**
 * 呈现描述里**文件块**的防御性解码（U14，硬切 C3b）。
 *
 * 文件块不是卡片正文：界面把它收进那一轮的文件区（`transcript-namespaced.ts`），
 * 所以这里把它从 `blocks` 里摘出来，单独交成 `files`。与 `presentation.ts` 同一条纪律：
 *
 *  - 缺标识或名称的条目**整条丢弃**——没有名字的文件行在屏幕上说不出任何事；
 *  - 其余格非法即当作缺席：大小只认非负整数，状态只认闭集，取代目标只认非空串；
 *  - 未知字段一律不带过来（例如下载地址：取回方式归宿主，线上只有不透明定位符）；
 *  - 一块至多 50 条（与条目列表同一上限），多块按出现顺序合并。
 */
import { DISPLAY_FILE_STATUSES, type DisplayFileStatus } from '@topos/core/protocol';

/** 一块里最多几份文件。 */
const FILE_LIMIT = 50;
/** 名称与标识的长度上限：文件名可能带相对路径，比抬头那一行宽。 */
const NAME_LIMIT = 512;

export interface PresentationFile {
  readonly id: string;
  readonly name: string;
  readonly bytes?: number | undefined;
  readonly mediaType?: string | undefined;
  readonly locator?: string | undefined;
  readonly status?: DisplayFileStatus | undefined;
  readonly replaces?: string | undefined;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function tokenOf(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const text = value.trim();
  return text === '' || text.length > NAME_LIMIT ? undefined : text;
}

function statusOf(value: unknown): DisplayFileStatus | undefined {
  return typeof value === 'string' && (DISPLAY_FILE_STATUSES as readonly string[]).includes(value)
    ? (value as DisplayFileStatus)
    : undefined;
}

function fileOf(raw: unknown): PresentationFile | undefined {
  const record = recordOf(raw);
  const id = tokenOf(record?.id);
  const name = tokenOf(record?.name);
  if (record === undefined || id === undefined || name === undefined) {
    return undefined;
  }
  const bytes =
    typeof record.bytes === 'number' && Number.isSafeInteger(record.bytes) && record.bytes >= 0
      ? record.bytes
      : undefined;
  const mediaType = tokenOf(record.mediaType);
  const locator = tokenOf(record.locator);
  const status = statusOf(record.status);
  const replaces = tokenOf(record.replaces);
  return {
    id,
    name,
    ...(bytes === undefined ? {} : { bytes }),
    ...(mediaType === undefined ? {} : { mediaType }),
    ...(locator === undefined ? {} : { locator }),
    ...(status === undefined ? {} : { status }),
    ...(replaces === undefined ? {} : { replaces }),
  };
}

/** 这一块是不是文件块。 */
function isFilesBlock(raw: unknown): boolean {
  return recordOf(raw)?.kind === 'files';
}

/** 读出一份描述里全部文件块的条目；一块都没有时返回 `undefined`。 */
export function presentationFilesOf(
  blocks: readonly unknown[],
): readonly PresentationFile[] | undefined {
  const fileBlocks = blocks.filter(isFilesBlock);
  if (fileBlocks.length === 0) {
    return undefined;
  }
  return fileBlocks.flatMap((block) => {
    const entries = recordOf(block)?.files;
    return (Array.isArray(entries) ? entries.slice(0, FILE_LIMIT) : []).flatMap((entry) => {
      const file = fileOf(entry);
      return file === undefined ? [] : [file];
    });
  });
}
