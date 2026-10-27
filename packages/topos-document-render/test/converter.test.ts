import { existsSync } from 'node:fs';
import { lstat, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  SandboxUnavailableError,
  type ProcessRunRequest,
  type ProcessRunResult,
  type SandboxPolicy,
  type SandboxSeam,
} from '@topos/core';

import { createSofficePdfConverter } from '@/converter.js';
import { DocumentRenderError } from '@/errors.js';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-converter-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

interface Recorded {
  readonly policies: SandboxPolicy[];
  readonly requests: ProcessRunRequest[];
}

const OK: ProcessRunResult = {
  exitCode: 0,
  stdout: '',
  stderr: '',
  timedOut: false,
  outputTruncated: false,
};

function sandboxRecording(recorded: Recorded): SandboxSeam {
  return {
    confine(argv, policy) {
      recorded.policies.push(policy);
      return {
        backend: 'fake',
        argv: ['sandbox-wrap', ...argv],
        enforcement: 'full',
        denialSignatures: [],
        runnerFailureRules: [],
      };
    },
  };
}

/** 假 soffice：从 argv 里取 --outdir 与输入文件，写一份 PDF 出来。 */
function fakeRunner(
  recorded: Recorded,
  respond: (request: ProcessRunRequest) => Promise<ProcessRunResult> = async (request) => {
    const outdir = request.argv[request.argv.indexOf('--outdir') + 1] ?? '';
    const input = request.argv[request.argv.length - 1] ?? '';
    await writeFile(path.join(outdir, `${path.parse(input).name}.pdf`), '%PDF-1.4 fake');
    return OK;
  },
) {
  return {
    run: async (request: ProcessRunRequest) => {
      recorded.requests.push(request);
      return respond(request);
    },
  };
}

function converterWith(recorded: Recorded, runner = fakeRunner(recorded)) {
  return createSofficePdfConverter({
    executable: '/opt/lo/soffice',
    runner,
    sandbox: sandboxRecording(recorded),
    workRoot: path.join(root, 'jobs'),
    env: { PATH: '/usr/bin', OPENAI_API_KEY: 'secret', HOME: '/Users/real' },
  });
}

describe('createSofficePdfConverter', () => {
  it('argv 结构：无头转换、输出到作业目录、用户配置目录指进作业目录；先经沙箱包装', async () => {
    const recorded: Recorded = { policies: [], requests: [] };
    const pdf = await converterWith(recorded).toPdf({
      name: 'deck/报告.docx',
      bytes: new Uint8Array([1, 2]),
    });

    expect(new TextDecoder().decode(pdf)).toBe('%PDF-1.4 fake');
    const [request] = recorded.requests;
    const argv = request?.argv ?? [];
    expect(argv[0]).toBe('sandbox-wrap');
    expect(argv[1]).toBe('/opt/lo/soffice');
    expect(argv).toContain('--headless');
    expect(argv.slice(argv.indexOf('--convert-to'), argv.indexOf('--convert-to') + 2)).toEqual([
      '--convert-to',
      'pdf',
    ]);
    const jobDir = request?.cwd ?? '';
    expect(argv.find((arg) => arg.startsWith('-env:UserInstallation=file://'))).toContain(jobDir);
    expect(argv[argv.length - 1]).toBe(path.join(jobDir, 'input.docx'));
    expect(request?.detached).toBe(true);
  });

  it('沙箱策略：只读 + 作业目录是唯一额外可写根', async () => {
    const recorded: Recorded = { policies: [], requests: [] };
    await converterWith(recorded).toPdf({ name: 'a.pptx', bytes: new Uint8Array([1]) });

    const jobDir = recorded.requests[0]?.cwd;
    expect(recorded.policies).toEqual([
      { mode: 'read-only', workspaceRoot: jobDir, extraWritableRoots: [jobDir] },
    ]);
  });

  it.runIf(process.platform === 'darwin')('macOS 的 LibreOffice IPC 留在受限作业目录', async () => {
    const recorded: Recorded = { policies: [], requests: [] };
    let socketPath = '';
    await converterWith(
      recorded,
      fakeRunner(recorded, async (request) => {
        const socketArg = request.argv.find((arg) => arg.startsWith('-env:OSL_SOCKET_PATH='));
        socketPath = socketArg?.slice('-env:OSL_SOCKET_PATH='.length) ?? '';
        expect(socketPath).not.toBe('');
        expect(await realpath(socketPath)).toBe(request.cwd);
        const outdir = request.argv[request.argv.indexOf('--outdir') + 1] ?? '';
        await writeFile(path.join(outdir, 'input.pdf'), '%PDF');
        return OK;
      }),
    ).toPdf({ name: 'a.docx', bytes: new Uint8Array([1]) });

    await expect(lstat(socketPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.runIf(process.platform === 'darwin')('macOS 转换在受限作业里发现系统中文字体', async () => {
    const recorded: Recorded = { policies: [], requests: [] };
    await converterWith(
      recorded,
      fakeRunner(recorded, async (request) => {
        const config = request.env.FONTCONFIG_FILE;
        expect(config?.startsWith(request.cwd)).toBe(true);
        const xml = await readFile(config ?? '', 'utf8');
        expect(xml).toContain('/System/Library/Fonts');
        expect(xml).toContain('/System/Library/Fonts/Supplemental');
        expect(xml).toContain(path.join(request.cwd, 'font-cache'));
        const outdir = request.argv[request.argv.indexOf('--outdir') + 1] ?? '';
        await writeFile(path.join(outdir, 'input.pdf'), '%PDF');
        return OK;
      }),
    ).toPdf({ name: 'a.docx', bytes: new Uint8Array([1]) });
  });

  it('子进程环境只给白名单里的键，HOME 与临时目录指进作业目录', async () => {
    const recorded: Recorded = { policies: [], requests: [] };
    await converterWith(recorded).toPdf({ name: 'a.xlsx', bytes: new Uint8Array([1]) });

    const request = recorded.requests[0];
    expect(request?.env.OPENAI_API_KEY).toBeUndefined();
    expect(request?.env.PATH).toBe('/usr/bin');
    expect(request?.env.HOME).toBe(request?.cwd);
    expect(request?.env.TMPDIR?.startsWith(request.cwd)).toBe(true);
  });

  it('作业目录用完即删，成功与失败都一样', async () => {
    const recorded: Recorded = { policies: [], requests: [] };
    await converterWith(recorded).toPdf({ name: 'a.docx', bytes: new Uint8Array([1]) });
    const failing = converterWith(
      recorded,
      fakeRunner(recorded, async () => ({ ...OK, exitCode: 1, stderr: 'boom' })),
    );
    await failing.toPdf({ name: 'b.docx', bytes: new Uint8Array([1]) }).catch(() => undefined);

    expect(recorded.requests.map((request) => existsSync(request.cwd))).toEqual([false, false]);
    for (const request of recorded.requests) {
      const socketArg = request.argv.find((arg) => arg.startsWith('-env:OSL_SOCKET_PATH='));
      if (socketArg !== undefined) {
        await expect(lstat(socketArg.slice('-env:OSL_SOCKET_PATH='.length))).rejects.toMatchObject({
          code: 'ENOENT',
        });
      }
    }
    expect(await readdir(path.join(root, 'jobs'))).toEqual([]);
  });

  it('非零退出、超时、没有产出各自抛对应类别', async () => {
    const recorded: Recorded = { policies: [], requests: [] };
    const codeOf = async (result: ProcessRunResult | 'no-output') => {
      const converter = converterWith(
        recorded,
        fakeRunner(recorded, async () => (result === 'no-output' ? OK : result)),
      );
      const error = await converter
        .toPdf({ name: 'x.docx', bytes: new Uint8Array([1]) })
        .catch((e: unknown) => e);
      return error instanceof DocumentRenderError ? error.code : 'not-thrown';
    };

    expect(await codeOf({ ...OK, exitCode: 81, stderr: 'fail' })).toBe('conversion-failed');
    expect(await codeOf({ ...OK, exitCode: null, timedOut: true })).toBe('timeout');
    expect(await codeOf({ ...OK, exitCode: null, spawnError: 'ENOENT' })).toBe('cannot-run');
    expect(await codeOf('no-output')).toBe('conversion-failed');
  });

  it('本机没有可用沙箱后端时不起进程（fail-closed）', async () => {
    const recorded: Recorded = { policies: [], requests: [] };
    const converter = createSofficePdfConverter({
      executable: '/opt/lo/soffice',
      runner: fakeRunner(recorded),
      sandbox: {
        confine() {
          throw new SandboxUnavailableError([]);
        },
      },
      workRoot: path.join(root, 'jobs'),
      env: {},
    });
    const error = await converter
      .toPdf({ name: 'a.docx', bytes: new Uint8Array([1]) })
      .catch((e: unknown) => e);

    expect((error as DocumentRenderError).code).toBe('cannot-run');
    expect(recorded.requests).toEqual([]);
  });

  it('串行：第二次转换等第一次结束才起', async () => {
    const recorded: Recorded = { policies: [], requests: [] };
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let running = 0;
    let peak = 0;
    const converter = converterWith(
      recorded,
      fakeRunner(recorded, async (request) => {
        running += 1;
        peak = Math.max(peak, running);
        if (recorded.requests.length === 1) {
          await gate;
        }
        const outdir = request.argv[request.argv.indexOf('--outdir') + 1] ?? '';
        await writeFile(path.join(outdir, 'input.pdf'), '%PDF');
        running -= 1;
        return OK;
      }),
    );
    const first = converter.toPdf({ name: 'a.docx', bytes: new Uint8Array([1]) });
    const second = converter.toPdf({ name: 'b.docx', bytes: new Uint8Array([2]) });
    // 轮询到第一次真的起了，再让出若干轮事件循环给第二次「抢跑」的机会，然后才放行。
    for (let tick = 0; tick < 200 && recorded.requests.length === 0; tick += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    for (let tick = 0; tick < 50; tick += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    const startedWhileFirstBlocked = recorded.requests.length;
    release();
    await Promise.all([first, second]);

    expect(startedWhileFirstBlocked).toBe(1);
    expect(recorded.requests).toHaveLength(2);
    expect(peak).toBe(1);
  });

  it('新用户目录里预置：链接与字段从不更新、宏与 OLE/DDE 停用（Calc 与 Writer 的「从不」取值不同）', async () => {
    const recorded: Recorded = { policies: [], requests: [] };
    let seeded = '';
    await converterWith(
      recorded,
      fakeRunner(recorded, async (request) => {
        seeded = await readFile(
          path.join(request.cwd, 'profile', 'user', 'registrymodifications.xcu'),
          'utf8',
        );
        const outdir = request.argv[request.argv.indexOf('--outdir') + 1] ?? '';
        await writeFile(path.join(outdir, 'input.pdf'), '%PDF');
        return OK;
      }),
    ).toPdf({ name: 'a.docx', bytes: new Uint8Array([1]) });
    const items = [
      ...seeded.matchAll(/oor:path="([^"]+)"><prop oor:name="([^"]+)"[^>]*><value>([^<]+)</gu),
    ].map((match) => `${match[1] ?? ''}#${match[2] ?? ''}=${match[3] ?? ''}`);

    expect(items).toEqual(
      expect.arrayContaining([
        '/org.openoffice.Office.Writer/Content/Update#Link=2',
        '/org.openoffice.Office.Writer/Content/Update#Field=false',
        '/org.openoffice.Office.Calc/Content/Update#Link=1',
        '/org.openoffice.Office.Common/Security/Scripting#DisableMacrosExecution=true',
        '/org.openoffice.Office.Common/Security/Scripting#DisableActiveContent=true',
        '/org.openoffice.Office.Common/Security/Scripting#BlockUntrustedRefererLinks=true',
      ]),
    );
  });

  it('版本探针不排在转换后面：转换卡住时它照样完成', async () => {
    const recorded: Recorded = { policies: [], requests: [] };
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const converter = converterWith(
      recorded,
      fakeRunner(recorded, async (request) => {
        if (request.argv.includes('--version')) {
          return { ...OK, stdout: 'LibreOffice 24.8.4.2 abc' };
        }
        await gate;
        const outdir = request.argv[request.argv.indexOf('--outdir') + 1] ?? '';
        await writeFile(path.join(outdir, 'input.pdf'), '%PDF');
        return OK;
      }),
    );
    const converting = converter.toPdf({ name: 'a.docx', bytes: new Uint8Array([1]) });
    for (let tick = 0; tick < 200 && recorded.requests.length === 0; tick += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    expect(await converter.version()).toContain('24.8');
    release();
    await converting;
  });

  it('版本探针走同一条受限路径并返回标准输出', async () => {
    const recorded: Recorded = { policies: [], requests: [] };
    const converter = converterWith(
      recorded,
      fakeRunner(recorded, async () => ({ ...OK, stdout: 'LibreOffice 24.8.4.2 abc' })),
    );

    expect(await converter.version()).toBe('LibreOffice 24.8.4.2 abc');
    expect(recorded.requests[0]?.argv).toContain('--version');
    expect(recorded.policies[0]?.mode).toBe('read-only');
  });
});
