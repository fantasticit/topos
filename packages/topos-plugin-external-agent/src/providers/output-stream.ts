/**
 * **命令输出的累加：增量节流成帧，完成时只补没显示过的那一截。**
 *
 * 协议只有「按 callId 追加」一种语义（`ToolProgressEvent` 只有 `callId` 与 `text`，节流约定在
 * 发送侧，见 `@topos/core/protocol` 的 `tool.pending` 注释），所以这里只追加、不回改。
 * 窗口与字节档都是内部节流，不是产品承诺；只合并，不丢字节，不模拟打字。
 */
import type { ProviderToolEvent } from './engine-events.js';

/** 同一调用的增量最多攒这么久再成帧。 */
export const OUTPUT_WINDOW_MS = 100;
/** 同一调用攒够这么多字节就不等窗口。 */
export const OUTPUT_MAX_BYTES = 4096;
/** 完成输出与已显示输出对不上开头时，用已显示部分末尾这么长的一段去对位。 */
const ANCHOR_CHARS = 256;

/**
 * 已显示 `streamed`，完成时拿到整段 `final`，还需追加哪一截。
 *
 * 依次：`final` 以 `streamed` 开头 → 取余下；`streamed` 已包含 `final` → 空；
 * `final` 里找得到 `streamed` 末尾锚点 → 取锚点之后（取最后一处，宁可少补也不重复）；
 * 都不满足才整段追加——那是两段真不相干，重复一次好过丢掉。
 */
export function completionRest(streamed: string, final: string): string {
  if (final.startsWith(streamed)) {
    return final.slice(streamed.length);
  }
  if (streamed.includes(final)) {
    return '';
  }
  const anchor = streamed.slice(-ANCHOR_CHARS);
  const at = final.lastIndexOf(anchor);
  return at < 0 ? final : final.slice(at + anchor.length);
}

const encoder = new TextEncoder();

interface Buffered {
  text: string;
  bytes: number;
}

/**
 * 按 callId 攒输出增量：窗口到点或字节到档才交出一帧 `progress`。
 * 交出走构造时给的 `release`，调用方负责把它排进投递队列。
 */
export class OutputThrottle {
  private readonly buffers = new Map<string, Buffered>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  public constructor(private readonly release: (event: ProviderToolEvent) => void) {}

  public push(callId: string, text: string): void {
    if (text === '') {
      return;
    }
    const buffer = this.buffers.get(callId) ?? { text: '', bytes: 0 };
    buffer.text += text;
    buffer.bytes += encoder.encode(text).length;
    this.buffers.set(callId, buffer);
    if (buffer.bytes >= OUTPUT_MAX_BYTES) {
      this.flush(callId);
      return;
    }
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      this.flush();
    }, OUTPUT_WINDOW_MS);
  }

  /** 交出某一调用（缺省为全部）缓冲中的输出。 */
  public flush(callId?: string): void {
    const ids = callId === undefined ? [...this.buffers.keys()] : [callId];
    for (const id of ids) {
      const buffer = this.buffers.get(id);
      if (buffer !== undefined) {
        this.buffers.delete(id);
        this.release({ kind: 'tool', phase: 'progress', callId: id, text: buffer.text });
      }
    }
    if (this.buffers.size === 0 && this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }
}
