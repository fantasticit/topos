/**
 * 行分帧。
 *
 * 管道给的是字节块，块边界与行边界毫无关系——一帧可能横跨三个块，一个块也可能
 * 含三帧半。半行必须留在缓冲里等下一块，这是 stdio 传输最容易写错的一处：
 * 漏掉它的代码在小消息下永远是对的，在模型吐出一段长文本的那一刻突然开始丢帧。
 *
 * 三条口径：
 *  - 分隔符是 `\n`，行尾的 `\r` 一并剥掉（Windows 管道会带它）。
 *  - **空行直接跳过**，不当成解码失败：心跳与手工调试都可能敲出空行。
 *  - 缓冲有上限。没有上限的话，对端发来一个不含换行的无穷流会把内存吃光，
 *    而现象是进程被 OOM 杀掉，看不出跟传输有关。
 */

/** 单行上限。超过即判定对端不在说本协议——一帧再大也不该有这个量级。 */
export const MAX_LINE_BYTES = 16 * 1024 * 1024;

export interface LineSplitterOptions {
  readonly maxLineBytes?: number;
  /** 单行超限。**必须显式处理**：静默截断会产出一个合法但内容错误的帧。 */
  readonly onOverflow?: (droppedBytes: number) => void;
}

export interface LineSplitter {
  /** 喂一块文本，吐出其中完整的行。半行留在内部缓冲。 */
  push(chunk: string): readonly string[];
  /** 流结束：把缓冲里剩下的（若非空白）当作最后一行吐出。 */
  flush(): readonly string[];
}

export function createLineSplitter(options: LineSplitterOptions = {}): LineSplitter {
  const limit = options.maxLineBytes ?? MAX_LINE_BYTES;
  let buffer = '';

  return {
    push(chunk: string): readonly string[] {
      const lines: string[] = [];
      let start = 0;
      let newline = chunk.indexOf('\n');
      while (newline !== -1) {
        const line = (buffer + chunk.slice(start, newline)).replace(/\r$/, '');
        buffer = '';
        if (line.trim() !== '') {
          lines.push(line);
        }
        start = newline + 1;
        newline = chunk.indexOf('\n', start);
      }
      // 只在新块里找分隔符；半行累积期间不重新扫描此前已检查过的前缀。
      buffer += chunk.slice(start);
      if (buffer.length > limit) {
        options.onOverflow?.(buffer.length);
        buffer = '';
      }
      return lines;
    },
    flush(): readonly string[] {
      const rest = buffer.replace(/\r$/, '');
      buffer = '';
      return rest.trim() === '' ? [] : [rest];
    },
  };
}
