import type { ProcessRunner } from '@topos/core';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

import type { LocalAgentProvider } from '../agent-profile.js';

export interface LocalAgentCandidate {
  readonly provider: LocalAgentProvider;
  readonly command: string;
  readonly displayName: string;
  readonly version: string;
}

export interface LocalAgentDiscoveryOptions {
  readonly runner: ProcessRunner;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

type Candidate = Omit<LocalAgentCandidate, 'version'>;

const CANDIDATES = [
  { provider: 'claude-code', command: 'claude', displayName: 'Claude Code' },
  { provider: 'codex', command: 'codex', displayName: 'Codex' },
  { provider: 'gemini', command: 'gemini', displayName: 'Gemini CLI' },
] as const satisfies readonly Candidate[];

async function candidatesOf(env: Readonly<Record<string, string>>): Promise<readonly Candidate[]> {
  const home = env.HOME;
  const extra: { provider: LocalAgentProvider; command: string; displayName: string }[] = [];
  if (home !== undefined) {
    extra.push(
      {
        provider: 'claude-code',
        command: path.join(home, '.local/bin/claude'),
        displayName: 'Claude Code',
      },
      { provider: 'codex', command: path.join(home, '.local/bin/codex'), displayName: 'Codex' },
      {
        provider: 'gemini',
        command: path.join(home, '.local/bin/gemini'),
        displayName: 'Gemini CLI',
      },
    );
    try {
      const versions = await readdir(path.join(home, '.nvm/versions/node'));
      /*
       * nvm 装的那几家都在同一个 `bin` 下。**三家一起找**：只找 Claude Code 的话，
       * 一个用 nvm 装了 Gemini CLI 的用户在界面上看到的是"没检测到"，而它就在那儿。
       */
      extra.push(
        ...versions.flatMap((version) =>
          (
            [
              ['claude-code', 'claude', 'Claude Code'],
              ['codex', 'codex', 'Codex'],
              ['gemini', 'gemini', 'Gemini CLI'],
            ] as const
          ).map(([provider, binary, displayName]) => ({
            provider,
            command: path.join(home, '.nvm/versions/node', version, 'bin', binary),
            displayName,
          })),
        ),
      );
    } catch {
      // 没有 nvm 是常态，继续检查其他候选位置。
    }
  }
  if (process.platform === 'darwin') {
    extra.push({
      provider: 'codex',
      command: '/Applications/ChatGPT.app/Contents/Resources/codex',
      displayName: 'Codex',
    });
  }
  return [...CANDIDATES, ...extra];
}

export async function discoverLocalAgents(
  options: LocalAgentDiscoveryOptions,
): Promise<readonly LocalAgentCandidate[]> {
  const found = await Promise.all(
    (await candidatesOf(options.env)).map(
      async (candidate): Promise<LocalAgentCandidate | undefined> => {
        const result = await options.runner.run({
          argv: [candidate.command, '--version'],
          cwd: options.cwd,
          env: options.env,
          timeoutMs: 5_000,
          maxOutputBytes: 16 * 1_024,
        });
        const version = `${result.stdout}\n${result.stderr}`.trim().split(/\r?\n/, 1)[0]?.trim();
        if (result.exitCode !== 0 || result.spawnError !== undefined || !version) {
          return undefined;
        }
        return { ...candidate, version };
      },
    ),
  );
  const present = found.filter((entry): entry is LocalAgentCandidate => entry !== undefined);
  return [...new Map(present.map((entry) => [entry.provider, entry])).values()];
}
