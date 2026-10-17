import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { ControlError } from '@topos/core/plugin-control';

import { bundleOf, type DiagnosticsSelection } from './bundle.js';
import { migrateLegacyDirectory } from '../legacy-dir.js';
import { automationDiagnosticsDirOf } from '../user-data.js';
import type { DiagnosticsContext } from './context.js';

export { DIAGNOSTICS_DIRNAME } from '../user-data.js';

const LEGACY_MARKER = '.legacy-diagnostics-migrated.json';

/** 上一代的落点：布局根下的 `diagnostics/`。只在这里出现，仅供一次性搬家读取。 */
function legacyDiagnosticsDirOf(layoutRoot: string): string {
  return path.join(layoutRoot, 'diagnostics');
}

export interface DiagnosticsExportReceipt {
  readonly path: string;
  readonly taskCount: number;
  readonly runCount: number;
  readonly sessionCount: number;
  readonly bytes: number;
}

export interface DiagnosticsPort {
  export(selection?: DiagnosticsSelection): Promise<DiagnosticsExportReceipt>;
  reveal(): Promise<{ readonly path: string }>;
}

export interface RevealCommand {
  readonly command: string;
  readonly args: readonly string[];
}

function stampOf(epochMs: number): string {
  return new Date(epochMs)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, '');
}

async function writeFresh(dir: string, at: number, text: string): Promise<string> {
  const base = path.join(dir, `diagnostics-${stampOf(at)}`);
  for (let nth = 1; ; nth += 1) {
    const target = nth === 1 ? `${base}.json` : `${base}-${String(nth)}.json`;
    try {
      await writeFile(target, text, { encoding: 'utf8', flag: 'wx' });
      return target;
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error;
      }
    }
  }
}

export function diagnosticsRevealCommandOf(
  platform: string,
  target: string,
): RevealCommand | undefined {
  if (platform === 'darwin') {
    return { command: 'open', args: [target] };
  }
  if (platform === 'win32') {
    return { command: 'explorer.exe', args: [target] };
  }
  if (platform === 'linux') {
    return { command: 'xdg-open', args: [target] };
  }
  return undefined;
}

function revealPath(command: RevealCommand): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command.command, [...command.args], {
      stdio: 'ignore',
      detached: true,
      windowsHide: true,
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

function revealUnsupported(platform: string, target: string): ControlError {
  return new ControlError(
    'REVEAL_UNSUPPORTED',
    `当前系统（${platform}）没有可用的文件管理器调用方式，无法为您打开该位置。` +
      `诊断信息导出后会存放在：${target}。` +
      '请手动前往该文件夹取走这份文件。',
  );
}

export function createDiagnostics(
  host: DiagnosticsContext,
  options: {
    readonly now?: (() => number) | undefined;
    readonly platform?: string | undefined;
    readonly run?: ((command: RevealCommand) => Promise<void>) | undefined;
  } = {},
): DiagnosticsPort {
  const now = options.now ?? Date.now;
  const dir = automationDiagnosticsDirOf(host.process.layout, host.userId);
  /** 上一代把导出放在家目录根的 `diagnostics/`；首次访问时搬进用户层数据目录。 */
  const settle = (): void => {
    migrateLegacyDirectory({
      legacyDir: legacyDiagnosticsDirOf(host.process.layout.root),
      targetDir: dir,
      markerName: LEGACY_MARKER,
    });
  };
  return {
    export: async (selection) => {
      settle();
      const at = now();
      const { bundle, runCount, sessionCount } = await bundleOf(host, at, selection);
      await mkdir(dir, { recursive: true });
      const text = `${JSON.stringify(bundle, null, 2)}\n`;
      const target = await writeFresh(dir, at, text);
      return {
        path: target,
        taskCount: bundle.tasks.length,
        runCount,
        sessionCount,
        bytes: Buffer.byteLength(text, 'utf8'),
      };
    },
    reveal: async () => {
      settle();
      await mkdir(dir, { recursive: true });
      const platform = options.platform ?? process.platform;
      const command = diagnosticsRevealCommandOf(platform, dir);
      if (command === undefined) {
        throw revealUnsupported(platform, dir);
      }
      await (options.run ?? revealPath)(command);
      return { path: dir };
    },
  };
}
