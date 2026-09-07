import { createHash } from 'node:crypto';
import type { DocStore } from '@topos/core';
import type { ProcessSupervisor } from '../ports.js';
import { capture, type CapturedProcess } from './capture.js';

export interface NodeWorkspaceOptions {
  readonly root: string;
  readonly docs: DocStore;
  readonly supervisor: ProcessSupervisor;
  readonly env: Readonly<Record<string, string>>;
}

export function digest(text: string | Uint8Array): string {
  return createHash('sha256').update(text).digest('hex');
}

export class GitCommands {
  private readonly env: Readonly<Record<string, string>>;
  public constructor(public readonly options: NodeWorkspaceOptions) {
    this.env = Object.fromEntries(
      Object.entries(options.env).filter(([key]) => !/^(GIT_|TOPOS_)/iu.test(key)),
    );
  }
  public async raw(cwd: string, args: readonly string[]): Promise<CapturedProcess> {
    return capture(this.options.supervisor, 'git', args, cwd, this.env);
  }
  public async run(cwd: string, args: readonly string[]): Promise<Buffer> {
    const result = await this.raw(cwd, args);
    if (result.code !== 0) {
      throw new Error(result.error ?? result.stderr.toString('utf8') ?? 'Git 操作失败。');
    }
    return result.stdout;
  }
  public async text(cwd: string, args: readonly string[]): Promise<string> {
    return (await this.run(cwd, args)).toString('utf8').trim();
  }
  public async branch(cwd: string): Promise<string | undefined> {
    const result = await this.raw(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
    return result.code === 0 ? result.stdout.toString('utf8').trim() : undefined;
  }
  public async lock<T>(identity: string, action: () => Promise<T>): Promise<T> {
    const { docs } = this.options;
    if (docs.runExclusive === undefined) {
      throw new Error('Git 操作需要支持跨进程互斥的文档存储。');
    }
    return docs.runExclusive(`topos.external-agent/locks/${digest(identity)}.json`, action);
  }
}
