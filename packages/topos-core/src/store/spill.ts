/**
 * 超阈输出的溢出（spill）：完整内容进 `BlobStore`，调用方只留定位符与预览。
 *
 * 这层是纯逻辑，只依赖 `BlobStore` 接口，不碰文件系统——换成对象存储实现后
 * 这里一行都不用改。
 */
import type { BlobLocator, BlobStore } from './types.js';
import { StoreError } from './types.js';

/**
 * 预览尾部的截断标记。
 *
 * 预览**必须**自带"我被截断了"的证据：模型看到一段没有标记的文本，只会当成
 * 全部内容，然后基于半截数据做判断——这种错误在下游没有任何地方能被发现。
 */
export const TRUNCATION_MARKER = '……[内容已截断，完整内容见 locator]';

export interface SpillOptions {
  /** 预览保留的最大字符数（UTF-16 码元），必须为正。 */
  readonly limit: number;
}

export type SpillResult =
  /** 未超阈：原样返回，不写盘、不产生定位符。 */
  | { readonly truncated: false; readonly preview: string; readonly bytes: number }
  /** 已超阈：完整内容已落盘，`preview` 自带截断标记。 */
  | {
      readonly truncated: true;
      readonly preview: string;
      readonly bytes: number;
      readonly locator: BlobLocator;
    };

const encoder = new TextEncoder();

/** 高位代理项（U+D800–U+DBFF）：落在这里说明切开了一个代理对。 */
function endsWithLoneHighSurrogate(text: string): boolean {
  const last = text.charCodeAt(text.length - 1);
  return last >= 0xd800 && last <= 0xdbff;
}

/** 按字符数截断，且不把一个代理对切成半个码位（否则预览里会出现替换字符）。 */
function cut(text: string, limit: number): string {
  const head = text.slice(0, limit);
  return endsWithLoneHighSurrogate(head) ? head.slice(0, -1) : head;
}

/**
 * 截出预览并贴上截断标记。
 *
 * 导出它是为了**落盘失败时仍能给出同一种形状的预览**——两条路径各截各的，
 * 迟早会漂移出「有的带标记、有的不带」，而不带标记的那种没有任何地方能发现。
 */
export function previewOf(text: string, limit: number): string {
  return `${cut(text, limit)}${TRUNCATION_MARKER}`;
}

/**
 * 文本超过阈值就落盘并返回截断预览，否则原样返回。
 *
 * `bytes` 一律是**完整内容**的 UTF-8 字节数，与是否截断无关——调用方据此判断
 * "这坨东西有多大"，不该受预览长度影响。
 */
export async function spillText(
  store: BlobStore,
  text: string,
  options: SpillOptions,
): Promise<SpillResult> {
  if (!Number.isInteger(options.limit) || options.limit <= 0) {
    throw new StoreError('INVALID_ARGUMENT', `截断阈值必须是正整数，收到 ${String(options.limit)}`);
  }

  const bytes = encoder.encode(text);
  if (text.length <= options.limit) {
    return { truncated: false, preview: text, bytes: bytes.byteLength };
  }

  const ref = await store.put(bytes);
  return {
    truncated: true,
    preview: `${cut(text, options.limit)}${TRUNCATION_MARKER}`,
    bytes: bytes.byteLength,
    locator: ref.locator,
  };
}
