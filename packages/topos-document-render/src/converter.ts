/**
 * 文档字节 → PDF：在受限环境里起一次 `soffice --headless --convert-to pdf`（design §二、§五）。
 *
 * ## 每次转换一个私有作业目录
 *
 * 源字节先写进作业目录，`soffice` 只读这一份副本，不直接读工作区；用户配置目录
 * （`-env:UserInstallation`）、`HOME`、`TMPDIR` 也全部指进去。沙箱策略是 `read-only` +
 * 作业目录为**唯一**额外可写根。结束后整目录删掉。这样转换器不依赖任何一次运行的工作区，
 * 没有运行上下文的桌面预览也能调它。
 *
 * ## fail-closed
 *
 * `confine` 抛（本机没有可用沙箱后端）时转换失败，**不退回不受限执行**（`exec/sandbox.ts` D7）。
 *
 * ## 串行
 *
 * 一个进程级队列、并发 1：LibreOffice 一次起一个就够慢了，并发起来只会互相抢 CPU 与内存。
 */
import { randomBytes } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type { ProcessRunResult, ProcessRunner, SandboxSeam } from '@topos/core';

import { DocumentRenderError } from './errors.js';
import { jobInputNameOf } from './formats.js';

export const DEFAULT_CONVERT_TIMEOUT_MS = 120_000;
const VERSION_TIMEOUT_MS = 30_000;

/**
 * 预置进新用户目录的配置：不更新文档里的链接与字段、不执行宏、不启用 OLE / DDE（S3）。
 *
 * 键名与取值逐条对过 LibreOffice 的配置模式（`officecfg/registry/schema/org/openoffice/Office/`
 * 下 `Writer.xcs` / `Calc.xcs` / `Common.xcs`，2026-10-15 取自 LibreOffice/core master）：
 *
 * - Writer `Content/Update/Link`：0 总是 / 1 询问 / **2 从不**；
 * - Calc `Content/Update/Link`：0 总是 / **1 从不** / 2 询问——**两个组件的枚举不一样**，别抄错；
 * - Writer `Content/Update/Field = false`：载入时不更新字段（`INCLUDETEXT` 一类引用外部文件的字段）；
 * - Common `Security/Scripting`：`BlockUntrustedRefererLinks`（不拉取非受信位置的链接）、
 *   `MacroSecurityLevel = 3`（最高）、`DisableMacrosExecution`、`DisableActiveContent`
 *   （停用嵌入的 OLE 活动内容与 DDE）。
 *
 * 沙箱接缝只管文件效果、管不住网络，这些是能做的全部；**是否真的挡住了外链请求待真机
 * 抓包验证**——在那之前它不是强制边界（tasks 已知口子）。LibreOffice 不认识的键会被忽略。
 */
const REGISTRY_ITEMS: readonly (readonly [path: string, name: string, value: string])[] = [
  ['/org.openoffice.Office.Writer/Content/Update', 'Link', '2'],
  ['/org.openoffice.Office.Writer/Content/Update', 'Field', 'false'],
  ['/org.openoffice.Office.Calc/Content/Update', 'Link', '1'],
  ['/org.openoffice.Office.Common/Security/Scripting', 'BlockUntrustedRefererLinks', 'true'],
  ['/org.openoffice.Office.Common/Security/Scripting', 'MacroSecurityLevel', '3'],
  ['/org.openoffice.Office.Common/Security/Scripting', 'DisableMacrosExecution', 'true'],
  ['/org.openoffice.Office.Common/Security/Scripting', 'DisableActiveContent', 'true'],
];

export const REGISTRY_MODIFICATIONS = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">',
  ...REGISTRY_ITEMS.map(
    ([itemPath, name, value]) =>
      `<item oor:path="${itemPath}"><prop oor:name="${name}" oor:op="fuse"><value>${value}</value></prop></item>`,
  ),
  '</oor:items>',
  '',
].join('\n');

/** 从宿主环境里只挑这几样交给子进程；其余（含任何凭据）一概不给。 */
const PASSED_ENV_KEYS = ['PATH', 'Path', 'SystemRoot', 'LANG', 'LC_ALL'];

export interface SofficeConverterOptions {
  readonly executable: string;
  readonly runner: ProcessRunner;
  readonly sandbox: SandboxSeam;
  /** 作业目录的父目录；不存在会被建出来。 */
  readonly workRoot: string;
  /** 宿主进程的环境快照；只取 {@link PASSED_ENV_KEYS}。 */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** macOS 用户字体目录；与系统字体一起交给受限转换进程。 */
  readonly homedir?: string | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface ConvertInput {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly signal?: AbortSignal | undefined;
}

export interface SofficeConverter {
  /** 源字节 → PDF 字节。失败抛 {@link DocumentRenderError}。 */
  toPdf(input: ConvertInput): Promise<Uint8Array>;
  /** 在同样的受限环境里跑一次 `--version`，返回标准输出原文。 */
  version(signal?: AbortSignal): Promise<string>;
}

interface Job {
  readonly dir: string;
  readonly profile: string;
  readonly tmp: string;
  readonly out: string;
  readonly socketAlias?: string;
  readonly fontConfig?: string;
  readonly fontCache?: string;
}

function xmlText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function macFontConfig(job: Job, homedir: string | undefined): string {
  const fontDirs = [
    '/System/Library/Fonts',
    '/System/Library/Fonts/Supplemental',
    '/Library/Fonts',
    ...(homedir === undefined ? [] : [path.join(homedir, 'Library', 'Fonts')]),
  ];
  return [
    '<?xml version="1.0"?>',
    '<!DOCTYPE fontconfig SYSTEM "fonts.dtd">',
    '<fontconfig>',
    ...fontDirs.map((dir) => `  <dir>${xmlText(dir)}</dir>`),
    `  <cachedir>${xmlText(job.fontCache ?? '')}</cachedir>`,
    '</fontconfig>',
    '',
  ].join('\n');
}

async function openJob(options: SofficeConverterOptions): Promise<Job> {
  const { workRoot } = options;
  await mkdir(workRoot, { recursive: true });
  // 沙箱策略要求可写根是 realpath 过的（macOS 上 /var → /private/var）。
  const dir = await realpath(await mkdtemp(path.join(workRoot, 'job-')));
  const job = {
    dir,
    profile: path.join(dir, 'profile'),
    tmp: path.join(dir, 'tmp'),
    out: path.join(dir, 'out'),
    // LibreOffice 的 OSL pipe 忽略 TMPDIR。macOS 上用短别名把 socket 留在
    // 唯一可写的作业目录内，并避免较长的用户目录超过 Unix socket 路径上限。
    ...(process.platform === 'darwin'
      ? {
          socketAlias: `/private/tmp/topos-lo-${randomBytes(6).toString('hex')}`,
          fontConfig: path.join(dir, 'fonts.conf'),
          fontCache: path.join(dir, 'font-cache'),
        }
      : {}),
  };
  try {
    await Promise.all([
      mkdir(path.join(job.profile, 'user'), { recursive: true }),
      mkdir(job.tmp),
      mkdir(job.out),
      ...(job.fontCache === undefined ? [] : [mkdir(job.fontCache)]),
    ]);
    await writeFile(
      path.join(job.profile, 'user', 'registrymodifications.xcu'),
      REGISTRY_MODIFICATIONS,
    );
    if (job.fontConfig !== undefined) {
      await writeFile(job.fontConfig, macFontConfig(job, options.homedir));
    }
    if (job.socketAlias !== undefined) {
      await symlink(job.dir, job.socketAlias);
    }
    return job;
  } catch (error) {
    await rm(job.dir, { recursive: true, force: true });
    throw error;
  }
}

function childEnv(
  base: Readonly<Record<string, string | undefined>>,
  job: Job,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of PASSED_ENV_KEYS) {
    const value = base[key];
    if (value !== undefined) {
      env[key] = value;
    }
  }
  return {
    ...env,
    HOME: job.dir,
    USERPROFILE: job.dir,
    APPDATA: job.dir,
    LOCALAPPDATA: job.dir,
    TMPDIR: job.tmp,
    TMP: job.tmp,
    TEMP: job.tmp,
    ...(job.fontConfig === undefined ? {} : { FONTCONFIG_FILE: job.fontConfig }),
  };
}

function tailOf(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > 400 ? `…${trimmed.slice(-400)}` : trimmed;
}

function failureOf(result: ProcessRunResult, what: string): DocumentRenderError | undefined {
  if (result.spawnError !== undefined) {
    return new DocumentRenderError('cannot-run', `LibreOffice 未能启动：${result.spawnError}`);
  }
  if (result.timedOut) {
    return new DocumentRenderError('timeout', `${what}超时，进程已结束。`);
  }
  if (result.exitCode !== 0) {
    const detail = tailOf(result.stderr) || tailOf(result.stdout);
    return new DocumentRenderError(
      'conversion-failed',
      `${what}失败（退出码 ${String(result.exitCode)}）${detail === '' ? '' : `：${detail}`}`,
    );
  }
  return undefined;
}

async function runConfined(
  options: SofficeConverterOptions,
  job: Job,
  args: readonly string[],
  limitMs: number,
  signal: AbortSignal | undefined,
): Promise<ProcessRunResult> {
  const argv = [
    options.executable,
    ...(job.socketAlias === undefined ? [] : [`-env:OSL_SOCKET_PATH=${job.socketAlias}`]),
    `-env:UserInstallation=${pathToFileURL(job.profile).href}`,
    ...args,
  ];
  let confined;
  try {
    confined = options.sandbox.confine(argv, {
      mode: 'read-only',
      workspaceRoot: job.dir,
      extraWritableRoots: [job.dir],
    });
  } catch (error) {
    throw new DocumentRenderError(
      'cannot-run',
      `无法在受限环境中启动 LibreOffice：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return options.runner.run({
    argv: confined.argv,
    cwd: job.dir,
    env: childEnv(options.env, job),
    timeoutMs: limitMs,
    detached: true,
    ...(signal === undefined ? {} : { signal }),
  });
}

async function withJob<T>(
  options: SofficeConverterOptions,
  work: (job: Job) => Promise<T>,
): Promise<T> {
  const job = await openJob(options);
  try {
    return await work(job);
  } finally {
    try {
      if (job.socketAlias !== undefined) {
        await unlink(job.socketAlias);
      }
    } finally {
      await rm(job.dir, { recursive: true, force: true });
    }
  }
}

const CONVERT_FLAGS = [
  '--headless',
  '--invisible',
  '--nologo',
  '--nodefault',
  '--nolockcheck',
  '--norestore',
  '--convert-to',
  'pdf',
];

async function convertInJob(
  options: SofficeConverterOptions,
  job: Job,
  input: ConvertInput,
): Promise<Uint8Array> {
  const inputName = jobInputNameOf(input.name);
  const source = path.join(job.dir, inputName);
  await writeFile(source, input.bytes);
  const result = await runConfined(
    options,
    job,
    [...CONVERT_FLAGS, '--outdir', job.out, source],
    options.timeoutMs ?? DEFAULT_CONVERT_TIMEOUT_MS,
    input.signal,
  );
  const failure = failureOf(result, '文档转换');
  if (failure !== undefined) {
    throw failure;
  }
  try {
    return new Uint8Array(await readFile(path.join(job.out, `${path.parse(inputName).name}.pdf`)));
  } catch {
    throw new DocumentRenderError(
      'conversion-failed',
      '文档转换没有产出 PDF，文件可能已损坏或格式不受支持。',
    );
  }
}

async function versionInJob(
  options: SofficeConverterOptions,
  job: Job,
  signal: AbortSignal | undefined,
): Promise<string> {
  const result = await runConfined(
    options,
    job,
    ['--headless', '--version'],
    VERSION_TIMEOUT_MS,
    signal,
  );
  const failure = failureOf(result, '读取 LibreOffice 版本');
  if (failure !== undefined) {
    throw new DocumentRenderError('cannot-run', failure.message);
  }
  return result.stdout;
}

export function createSofficePdfConverter(options: SofficeConverterOptions): SofficeConverter {
  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  }
  return {
    toPdf: (input) => serial(() => withJob(options, (job) => convertInJob(options, job, input))),
    // 版本探针**不排进转换队列**：它是状态探测的一部分，排在一份 120 秒的转换后面，
    // 卡片与运行装配就跟着卡 120 秒。它自带独立作业目录，与转换并行不冲突。
    version: (signal) => withJob(options, (job) => versionInJob(options, job, signal)),
  };
}
