/**
 * 从一条可读流上按行取输入。
 *
 * **它是临时的输入端**：常驻输入区（模型正在吐字时仍可编辑、不被重绘冲掉）属于界面，
 * 接上之后由界面提供 `ReadLine`，本文件的存在不会改变循环的形状——循环只认
 * 「给我下一行」这一个动作，谁给的它不关心。
 *
 * 取流而不是直接取 `process.stdin`：进程的标准输入是宿主的东西，写死在这里，
 * 这段逻辑就只能在真的终端里跑一遍，而"按行切分"恰恰是容易在边界上出错的地方
 * （最后一行没有换行符、CRLF、流中途关闭）。
 */
import { createInterface, type Interface } from 'node:readline';

import type { ReadLine } from './types.js';

export interface LineReaderOptions {
  readonly input: NodeJS.ReadableStream;
  /** 回显与提示符写到哪里。不给即不回显（管道、测试）。 */
  readonly output?: NodeJS.WritableStream | undefined;
  /** 每次读之前打的提示符。没有 `output` 时无处可打，自动省略。 */
  readonly prompt?: string | undefined;
}

export interface LineReader {
  readonly readLine: ReadLine;
  /** 收掉底层接口。**幂等**——清理路径上没人保证只调一次。 */
  close(): void;
}

export function createLineReader(options: LineReaderOptions): LineReader {
  const terminal = (options.input as NodeJS.ReadStream).isTTY === true;
  const iface: Interface = createInterface({
    input: options.input,
    ...(options.output === undefined ? {} : { output: options.output }),
    terminal,
  });
  const lines = iface[Symbol.asyncIterator]();

  return {
    readLine: async (): Promise<string | undefined> => {
      if (options.output !== undefined && options.prompt !== undefined) {
        options.output.write(options.prompt);
      }
      const next = await lines.next();
      // `done` 即流结束。**不要把它折成空串**：空行是用户按了回车，两者不是一回事。
      return next.done === true ? undefined : next.value;
    },
    close: () => {
      iface.close();
    },
  };
}
