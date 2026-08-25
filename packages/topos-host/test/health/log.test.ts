import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  HEALTH_LOG_MAX_BYTES,
  captureStderr,
  createRotatingLog,
  type LogFileSink,
} from '@/health/log';

const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'topos-health-log-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

const read = (file: string): string => (existsSync(file) ? readFileSync(file, 'utf8') : '');

describe('排障日志', () => {
  it('逐行追加，落在指定文件上', () => {
    const dir = tempDir();
    const file = path.join(dir, 'daemon.log');
    const log = createRotatingLog({ path: file });
    log.write('监听出错');
    log.write('交还锁失败');
    log.close();
    expect(read(file).split('\n').filter(Boolean)).toStrictEqual(['监听出错', '交还锁失败']);
  });

  it('目录不存在时自己建出来（日志的意义就在于崩的时候它在）', () => {
    const dir = tempDir();
    const file = path.join(dir, 'nested', 'deeper', 'daemon.log');
    const log = createRotatingLog({ path: file });
    log.write('一行');
    log.close();
    expect(read(file)).toBe('一行\n');
  });

  it('写满上限之后旧的被切走、新的还在', () => {
    const dir = tempDir();
    const file = path.join(dir, 'daemon.log');
    // 每行 `第 N 行\n` 恰好 10 字节，上限 40 → 第 5 行落笔前轮转一次。
    const log = createRotatingLog({ path: file, maxBytes: 40 });
    for (let i = 0; i < 5; i += 1) {
      log.write(`第 ${i} 行`);
    }
    log.write('最后一行');
    log.close();

    const current = read(file);
    const rotated = read(`${file}.1`);
    expect(current).toContain('最后一行');
    expect(rotated).toContain('第 0 行');
    // 切走的那一段**不许**还留在当前这份里，否则"有上限"是假的。
    expect(current).not.toContain('第 0 行');
    expect(rotated.split('\n').filter(Boolean)).toHaveLength(4);
  });

  it('只留两段：反复轮转不会攒出第三个文件', () => {
    const dir = tempDir();
    const file = path.join(dir, 'daemon.log');
    const log = createRotatingLog({ path: file, maxBytes: 16 });
    for (let i = 0; i < 40; i += 1) {
      log.write(`行 ${i}`);
    }
    log.close();
    expect(readdirSync(dir).sort()).toStrictEqual(['daemon.log', 'daemon.log.1']);
    expect(read(`${file}.1`)).not.toContain('行 0');
  });

  it('接着一份已经到顶的旧文件启动时，第一行就该触发轮转', () => {
    const dir = tempDir();
    const file = path.join(dir, 'daemon.log');
    writeFileSync(file, `${'x'.repeat(64)}\n`, 'utf8');
    const log = createRotatingLog({ path: file, maxBytes: 32 });
    log.write('新一行');
    log.close();
    expect(read(file)).toBe('新一行\n');
    expect(read(`${file}.1`)).toContain('x');
  });

  it('单行比上限还长也照写不误（宁可超一行，不许丢线索）', () => {
    const dir = tempDir();
    const file = path.join(dir, 'daemon.log');
    const log = createRotatingLog({ path: file, maxBytes: 8 });
    const long = 'y'.repeat(200);
    log.write(long);
    log.close();
    expect(read(file)).toBe(`${long}\n`);
  });

  it('缺省上限与它替代的那条壳侧线路是同一个数，不是随手挑的', () => {
    expect(HEALTH_LOG_MAX_BYTES).toBe(5 * 1024 * 1024);
  });

  it('落盘失败不许把调用方打死——它就在 stderr 的路上', () => {
    const errors: unknown[] = [];
    const broken: LogFileSink = {
      sizeOf: () => 0,
      rotate: () => {
        throw new Error('rename 失败');
      },
      append: () => {
        throw new Error('磁盘满了');
      },
    };
    const log = createRotatingLog({
      path: '/nowhere/daemon.log',
      sink: broken,
      onError: (error) => {
        errors.push(error);
      },
    });
    log.write('一行');
    log.close();
    expect(errors).toHaveLength(1);
  });
});

describe('把 stderr 收进日志', () => {
  const fakeStream = () => {
    const seen: string[] = [];
    return {
      seen,
      stream: {
        write: (chunk: string | Uint8Array): boolean => {
          seen.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
          return true;
        },
      },
    };
  };

  it('落盘的同时原路照走（终端里直接起它的人不该因此看不到东西）', () => {
    const dir = tempDir();
    const file = path.join(dir, 'daemon.log');
    const log = createRotatingLog({ path: file });
    const fake = fakeStream();
    const stop = captureStderr({ log, stream: fake.stream });
    fake.stream.write('[topos-host] 监听出错：EMFILE\n');
    stop();
    log.close();
    expect(read(file)).toBe('[topos-host] 监听出错：EMFILE\n');
    expect(fake.seen).toStrictEqual(['[topos-host] 监听出错：EMFILE\n']);
  });

  it('一次写进来好几行就拆成好几行，空行不占地方', () => {
    const dir = tempDir();
    const file = path.join(dir, 'daemon.log');
    const log = createRotatingLog({ path: file });
    const fake = fakeStream();
    const stop = captureStderr({ log, stream: fake.stream });
    fake.stream.write('第一行\n\n第二行\n');
    stop();
    log.close();
    expect(read(file).split('\n').filter(Boolean)).toStrictEqual(['第一行', '第二行']);
  });

  it('撤销之后就不再收（撤销不干净等于把 stderr 永久劫持）', () => {
    const dir = tempDir();
    const file = path.join(dir, 'daemon.log');
    const log = createRotatingLog({ path: file });
    const fake = fakeStream();
    const stop = captureStderr({ log, stream: fake.stream });
    fake.stream.write('收到\n');
    stop();
    fake.stream.write('不该收到\n');
    log.close();
    expect(read(file)).toBe('收到\n');
    expect(fake.seen).toStrictEqual(['收到\n', '不该收到\n']);
  });

  it('日志写不出去时 stderr 仍然走得通', () => {
    const broken: LogFileSink = {
      sizeOf: () => 0,
      rotate: () => {},
      append: () => {
        throw new Error('磁盘满了');
      },
    };
    const log = createRotatingLog({ path: '/nowhere/daemon.log', sink: broken, onError: () => {} });
    const fake = fakeStream();
    const stop = captureStderr({ log, stream: fake.stream });
    fake.stream.write('还是要看得见\n');
    stop();
    expect(fake.seen).toStrictEqual(['还是要看得见\n']);
  });
});
