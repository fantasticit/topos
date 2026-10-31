/**
 * **后台服务开 V8 编译缓存：省一次全量编译，开不了就当没这回事。**
 *
 * 每次打开桌面端都要冷起一次后台服务（壳退出时把它停掉，没有常驻复用），宿主 + 内核 +
 * 二十多个插件的 JS 每次都从源码重新编译。实测开缓存中位数省约 80 ms（约 5%，高负载下噪声大，
 * 见 `openspec/changes/topos-portable-startup/tasks.md`「启动关键路径：第二轮」）。
 * 收益小，所以**失败必须静默**：缓存是锦上添花，不许因为它起不来。
 */
import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  compileCacheDirOf,
  enableSidecarCompileCache,
  scheduleCompileCacheFlush,
  type CompileCacheApi,
} from '@/compile-cache.js';
import type { PhaseValue } from '@/startup-timeline.js';

const STATUS = { FAILED: 0, ENABLED: 1, ALREADY_ENABLED: 2, DISABLED: 3 } as const;
const constants = { compileCacheStatus: STATUS };

describe('开编译缓存', () => {
  it('交给 Node 的就是选定的目录，开成了如实报告', () => {
    const asked: (string | undefined)[] = [];
    const outcome = enableSidecarCompileCache(
      {
        constants,
        enableCompileCache: (dir) => {
          asked.push(dir);
          return { status: STATUS.ENABLED };
        },
      },
      '/cache/here',
    );

    expect(asked).toEqual(['/cache/here']);
    expect(outcome).toBe('enabled');
  });

  it('用户已经用 NODE_COMPILE_CACHE 自己开过，也算开成', () => {
    expect(
      enableSidecarCompileCache(
        { constants, enableCompileCache: () => ({ status: STATUS.ALREADY_ENABLED }) },
        '/cache/here',
      ),
    ).toBe('enabled');
  });

  it('Node 太旧没有这个接口时不报错，报告不支持', () => {
    expect(enableSidecarCompileCache({}, '/cache/here')).toBe('unsupported');
  });

  it('目录写不了（Node 报失败）或接口抛错，都静默降级', () => {
    const refused = enableSidecarCompileCache(
      { constants, enableCompileCache: () => ({ status: STATUS.FAILED, message: 'EACCES' }) },
      '/cache/here',
    );
    const thrown = enableSidecarCompileCache(
      {
        constants,
        enableCompileCache: () => {
          throw new Error('boom');
        },
      },
      '/cache/here',
    );

    expect([refused, thrown]).toEqual(['failed', 'failed']);
  });

  it('用户用 NODE_DISABLE_COMPILE_CACHE 关掉时尊重它，不算开成', () => {
    expect(
      enableSidecarCompileCache(
        { constants, enableCompileCache: () => ({ status: STATUS.DISABLED }) },
        '/cache/here',
      ),
    ).toBe('disabled');
  });
});

/**
 * **就绪之后主动落盘（Q2）。** 从前缓存只在进程正常退出时写：每次退出都付一次写盘，
 * 被硬杀的那一次一个字节都不写。落盘是同步写一批文件，所以**推迟到首轮请求过去之后**，
 * 不许塞在就绪那一刻——那正是界面首轮请求涌进来的时候。
 */
describe('就绪之后落盘', () => {
  function harness(api: CompileCacheApi) {
    const jobs: (() => void)[] = [];
    const marks: { phase: string; detail?: Readonly<Record<string, PhaseValue>> }[] = [];
    scheduleCompileCacheFlush(
      (phase, detail) => {
        marks.push({ phase, ...(detail === undefined ? {} : { detail }) });
      },
      { api, defer: (job) => jobs.push(job) },
    );
    return { jobs, marks };
  }

  it('推迟执行：排上之前一次都不写，排到之后写一次并记一行', () => {
    let flushed = 0;
    const { jobs, marks } = harness({
      flushCompileCache: () => {
        flushed += 1;
      },
    });

    expect([flushed, jobs.length]).toEqual([0, 1]);
    jobs.forEach((job) => {
      job();
    });
    expect(flushed).toBe(1);
    expect(marks).toEqual([{ phase: 'compile-cache.flush', detail: { outcome: 'flushed' } }]);
  });

  it('Node 没有这个接口时如实记下不支持，不抛', () => {
    const { jobs, marks } = harness({});

    jobs.forEach((job) => {
      job();
    });
    expect(marks[0]?.detail).toEqual({ outcome: 'unsupported' });
  });

  it('落盘抛错只记失败，不把后台服务带倒', () => {
    const { jobs, marks } = harness({
      flushCompileCache: () => {
        throw new Error('EPERM');
      },
    });

    expect(() => {
      jobs.forEach((job) => {
        job();
      });
    }).not.toThrow();
    expect(marks[0]?.detail).toEqual({ outcome: 'failed' });
  });
});

describe('缓存目录', () => {
  it('macOS 与 Windows 放在每用户私有的系统临时目录下', () => {
    for (const platform of ['darwin', 'win32'] as const) {
      const dir = compileCacheDirOf(platform, {}, { homedir: '/u', tmpdir: '/per-user-tmp' });
      expect(path.dirname(dir)).toBe('/per-user-tmp');
    }
  });

  it('Linux 的 /tmp 是多用户共享的，改放每用户缓存目录', () => {
    const xdg = compileCacheDirOf(
      'linux',
      { XDG_CACHE_HOME: '/x' },
      { homedir: '/u', tmpdir: '/tmp' },
    );
    const fallback = compileCacheDirOf('linux', {}, { homedir: '/u', tmpdir: '/tmp' });

    expect(xdg.startsWith('/x/')).toBe(true);
    expect(fallback.startsWith('/u/.cache/')).toBe(true);
  });
});

/**
 * **Wire**：入口脚本真的在载入宿主之前开了缓存。
 *
 * 只能在载入之前开：开之后才编译的模块才进缓存，宿主与内核那一大张依赖图都在
 * `dist/main.js` 底下。这里把**真的入口脚本**拷进一个临时包目录，`dist/` 里放两份
 * 替身：`compile-cache.js` 直接转出本包源码（Node 自带类型擦除），`main.js` 在被载入时
 * 报告缓存目录——报得出来，就说明开缓存发生在载入它之前。
 */
describe('入口接线', () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root !== undefined) {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('入口在载入宿主之前就开好了缓存', async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'topos-compile-cache-wire-'));
    const tmp = path.join(root, 'tmp');
    await mkdir(path.join(root, 'bin'), { recursive: true });
    await mkdir(path.join(root, 'dist'), { recursive: true });
    await mkdir(tmp, { recursive: true });
    await copyFile(path.resolve('bin/topos-host.mjs'), path.join(root, 'bin', 'topos-host.mjs'));
    await writeFile(
      path.join(root, 'dist', 'compile-cache.js'),
      `export * from ${JSON.stringify(path.resolve('src/compile-cache.ts'))};\n`,
    );
    await writeFile(
      path.join(root, 'dist', 'main.js'),
      [
        "import * as nodeModule from 'node:module';",
        'const seen = nodeModule.getCompileCacheDir?.();',
        'export async function startFromArgv() {',
        '  process.stdout.write(JSON.stringify({ seen: seen ?? null }));',
        '}',
      ].join('\n'),
    );
    await writeFile(path.join(root, 'package.json'), '{"type":"module"}');

    const env: Record<string, string | undefined> = {
      ...process.env,
      TMPDIR: tmp,
      TMP: tmp,
      TEMP: tmp,
      XDG_CACHE_HOME: tmp,
    };
    delete env.NODE_COMPILE_CACHE;
    delete env.NODE_DISABLE_COMPILE_CACHE;
    const out = await new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(root ?? '', 'bin', 'topos-host.mjs')], {
        env,
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      let text = '';
      child.stdout.on('data', (chunk: Buffer) => {
        text += chunk.toString('utf8');
      });
      child.on('error', reject);
      child.on('exit', () => {
        resolve(text);
      });
    });

    const { seen } = JSON.parse(out) as { seen: string | null };
    expect(seen).not.toBeNull();
    expect(path.resolve(seen ?? '').startsWith(path.resolve(tmp))).toBe(true);
  });
});
