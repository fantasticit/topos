/**
 * 排障日志：**后台服务自己落一份、自己轮转**。
 *
 * 今天这条线是壳给的：sidecar 的 stderr 被 `forward_stderr` 逐行读走，写进
 * `sidecar.log`，到 5 MiB 就挪成 `.1`。而 daemon 化之后壳不再 spawn 它，**这条线整根
 * 断掉**——断掉之后没有任何一处会说，因为写 stderr 这个动作本身永远不报错。
 *
 * 断了之后丢的是什么，逐条数得出来，且全是排障时仅剩的线索：
 *  - `session-lock.ts` 的强制接管留痕（谁把谁的锁抢了）；
 *  - `held-locks.ts` 交还失败（下一次启动为什么接不回会话）；
 *  - `listen.ts` 已 listening 之后的监听出错——**服务停了、进程还活着**，界面永远
 *    停在"连接中"，而机器上一个字节的线索都没有。
 *
 * 三处都只写 stderr，一行代码都不必改：把 stderr 接过来就行（`captureStderr`）。
 *
 * ## 参数为什么是这两个数
 *
 * `HEALTH_LOG_MAX_BYTES` = 5 MiB、只留两段（当前 + `.1`），**与被它替代的那条壳侧线路
 * 逐字节相同**。这不是随手挑的：换个数就等于在替换一条既有线路的同时偷偷改了它的行为，
 * 而"日志占多少盘"这件事没有任何理由趁这次改。5 MiB 的理由壳里写着——一个反复崩溃的
 * 进程能在一夜之间把用户的磁盘写满，而排障要的只是最近那一段。
 */
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';

/** 日志上限。**与壳侧 `LOG_MAX_BYTES` 同一个数**（理由见文件头）。 */
export const HEALTH_LOG_MAX_BYTES = 5 * 1024 * 1024;

/** 后台日志的唯一落点，写入与位置查询共用。 */
export function daemonLogPath(home: string): string {
  return path.join(home, 'logs', 'daemon.log');
}

/** 落盘的三个动作。抽成接缝只为一件事：用例要造得出"写不出去"。 */
export interface LogFileSink {
  /** 文件不存在时返回 0。 */
  sizeOf(path: string): number;
  rotate(from: string, to: string): void;
  append(path: string, text: string): void;
}

const nodeSink: LogFileSink = {
  sizeOf: (target) => {
    try {
      return statSync(target).size;
    } catch {
      return 0;
    }
  },
  rotate: (from, to) => {
    renameSync(from, to);
  },
  append: (target, text) => {
    mkdirSync(path.dirname(target), { recursive: true });
    appendFileSync(target, text, { encoding: 'utf8', mode: 0o600 });
  },
};

export interface RotatingLogOptions {
  readonly path: string;
  readonly maxBytes?: number | undefined;
  readonly sink?: LogFileSink | undefined;
  /**
   * 落盘失败的出口。
   *
   * **不抛**：这条路上跑的是 stderr，抛出去等于"因为日志写不下来所以把服务打死"。
   * 壳里那份同样是 `let _ = ...` 一路吞掉，理由一字不差。给一个出口是为了让用例
   * 看得见失败，而不是让调用方去处理它。
   */
  readonly onError?: ((error: unknown) => void) | undefined;
}

export interface RotatingLog {
  /** 写一行（自带换行）。**永不抛**。 */
  write(line: string): void;
  close(): void;
}

export function createRotatingLog(options: RotatingLogOptions): RotatingLog {
  const sink = options.sink ?? nodeSink;
  const maxBytes = options.maxBytes ?? HEALTH_LOG_MAX_BYTES;
  const rotatedPath = `${options.path}.1`;
  // 接着盘上那一份算，不是从零算：重启一次就把上限重置的话，反复重启等于没有上限。
  const state = { size: sink.sizeOf(options.path), closed: false };

  return {
    write: (line: string) => {
      if (state.closed) {
        return;
      }
      const text = `${line}\n`;
      const bytes = Buffer.byteLength(text, 'utf8');
      try {
        // **写之前判**：写完再判会让文件短暂地超出上限，而超出的那一份正是崩溃现场
        // 最后一次落盘的机会。单行比上限还长时仍照写——宁可超一行，不许丢线索。
        if (state.size >= maxBytes) {
          sink.rotate(options.path, rotatedPath);
          state.size = 0;
        }
        sink.append(options.path, text);
        state.size += bytes;
      } catch (error: unknown) {
        options.onError?.(error);
      }
    },
    close: () => {
      state.closed = true;
    },
  };
}

/** 被接管的那条流。只要 `write`——用例给一个假的，进程给 `process.stderr`。 */
export interface StderrLike {
  write(chunk: string | Uint8Array, ...rest: readonly unknown[]): boolean;
}

export interface CaptureStderrOptions {
  readonly log: RotatingLog;
  readonly stream?: StderrLike | undefined;
}

/**
 * 把一条流上写出去的东西**顺带**抄进日志，返回撤销句柄。
 *
 * **原路照走**：从终端直接起这个二进制的人不该因此看不到东西，而且壳/开发期的
 * 现有排障路径全靠它。抄这一份是加法，不是改道。
 *
 * 撤销必须干净——撤不干净等于把 stderr 永久劫持，而下一个装上来的人会串成一条链。
 */
export function captureStderr(options: CaptureStderrOptions): () => void {
  const stream = options.stream ?? process.stderr;
  /*
   * **还原时放回去的是原样那个引用，不是 `bind` 出来的新函数。**
   *
   * 从前两者是同一个：`const original = stream.write.bind(stream)` 既当转调用、又当
   * 还原值。功能上没差别，但它让"撤销"这件事**不可观测**——撤销之后流上那个 `write`
   * 与装配之前不是同一个对象，于是任何一条用例都问不出"补丁摘掉了没有"。
   *
   * 而这条路上没有第二个观测面：`stopCapture()` 与 `log.close()` 在同一段收场里，
   * 关掉的日志会把"补丁还在流上"这件事一起遮住（写进去也是空操作）。实测过：删掉
   * `stopCapture()` 那一行，靠日志内容判断的用例照样绿。分成两个引用之后，
   * `stream.write === original` 就是那道闸本身。
   */
  const original = stream.write;
  const passThrough = original.bind(stream);
  const patched: StderrLike['write'] = (chunk, ...rest) => {
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    for (const line of text.split('\n')) {
      if (line.length > 0) {
        options.log.write(line);
      }
    }
    return passThrough(chunk, ...rest);
  };
  stream.write = patched;
  return () => {
    // 中途被别人再包了一层时**不还原**：还原会把那一层一起抹掉，而那一层可能是
    // 另一条同样在记账的路。
    if (stream.write === patched) {
      stream.write = original;
    }
  };
}
