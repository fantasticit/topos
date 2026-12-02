/**
 * 本机浏览器的状态：定位（便宜，每次读都做）+ 启动检测（贵，只在重新检测与保存时做，结果按
 * 可执行路径记在进程内）。设置页、就绪自报与打开浏览器问的都是这一个判据。
 */
import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { browserNameOf, locateBrowser, type LocateInput, type LocateSource } from './locate.js';
import { probeBrowser, type Probe, type ProbeResult } from './probe.js';

export type BrowserStatus =
  | {
      readonly available: true;
      readonly name: string;
      readonly executable: string;
      readonly source: LocateSource;
      /** 只有检测过、且拿得到版本时才有。 */
      readonly version?: string;
    }
  | {
      readonly available: false;
      readonly reason: 'not-found' | 'configured-invalid' | 'cannot-run';
    };

export type HostFacts = Omit<LocateInput, 'configuredPath'>;

export interface DetectorDeps {
  readonly facts?: () => HostFacts;
  readonly probe?: Probe;
}

export function isExecutableFile(file: string): boolean {
  try {
    if (!statSync(file).isFile()) {
      return false;
    }
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

const NODE_FACTS = (): HostFacts => ({
  platform: process.platform,
  env: process.env,
  homedir: homedir(),
  isExecutable: isExecutableFile,
});

export function createBrowserDetector(deps: DetectorDeps = {}) {
  const facts = deps.facts ?? NODE_FACTS;
  const probe = deps.probe ?? probeBrowser;
  const probed = new Map<string, ProbeResult>();
  return {
    facts,
    /** `verify` 为真时起一次无界面浏览器确认可用，并记下结果。 */
    async status(configuredPath: string, verify = false): Promise<BrowserStatus> {
      const located = locateBrowser({ ...facts(), configuredPath });
      if (located.kind === 'not-found') {
        return { available: false, reason: 'not-found' };
      }
      if (located.kind === 'configured-invalid') {
        return { available: false, reason: 'configured-invalid' };
      }
      if (verify) {
        probed.set(located.executable, await probe(located.executable));
      }
      const checked = probed.get(located.executable);
      if (checked?.ok === false) {
        return { available: false, reason: 'cannot-run' };
      }
      return {
        available: true,
        name: browserNameOf(located.executable),
        executable: located.executable,
        source: located.source,
        ...(checked?.version === undefined ? {} : { version: checked.version }),
      };
    },
  };
}

export type BrowserDetector = ReturnType<typeof createBrowserDetector>;
