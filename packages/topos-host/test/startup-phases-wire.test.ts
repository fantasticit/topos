/**
 * **Wire：阶段日志真的接在启动与收场那两条路上。**
 *
 * `startup-timeline.test.ts` 证明一行写得对；这里证明真的有人写——而且写在被接管的那条
 * stderr 上（也就是 `daemon.log`）。Windows 上「慢在哪一段」只能靠用户发回这份日志，
 * 一段缺了就等于那一段没有数据。
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createDaemonStop, daemonLogPath, startDaemon, type DaemonHandle } from '@/main.js';

import { tempHome } from './support.js';

const running: DaemonHandle[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const one of running.splice(0)) {
    await one.stop();
  }
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

function sink() {
  const lines: string[] = [];
  return {
    lines,
    stream: {
      write: (chunk: string | Uint8Array) => {
        lines.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
        return true;
      },
    },
  };
}

/** 一份空的插件目录：只为让「这次走哪种校验」有东西可判。 */
async function emptyCatalog(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-phase-catalog-'));
  dirs.push(root);
  await writeFile(
    path.join(root, 'plugin-catalog.json'),
    JSON.stringify({ version: 1, profile: 'fixture', entries: [] }),
  );
  return root;
}

/** 各阶段行里的 `phase=` 与附带取值。 */
function phasesOf(text: string): { phase: string; fields: Record<string, string> }[] {
  return text
    .split('\n')
    .filter((line) => line.includes('phase='))
    .map((line) => {
      const fields = Object.fromEntries(
        line
          .split(' ')
          .filter((part) => part.includes('='))
          .map((part) => part.split('=') as [string, string]),
      );
      return { phase: fields.phase ?? '', fields };
    });
}

async function start(shipped: 'same' | 'other') {
  const home = await tempHome();
  dirs.push(home);
  const catalog = await emptyCatalog();
  const err = sink();
  const daemon = await startDaemon({
    target: { home, userId: 'local' },
    argv: [],
    stderr: err.stream,
    pluginCatalogRoot: catalog,
    shippedPluginCatalogRoot: shipped === 'same' ? catalog : await emptyCatalog(),
  });
  running.push(daemon);
  return { daemon, home, err };
}

describe('启动各阶段进日志', () => {
  it('从开始到就绪逐段有一行，且按发生先后', async () => {
    const { err } = await start('same');
    const seen = phasesOf(err.lines.join('')).map((one) => one.phase);

    const order = ['startup.begin', 'startup.plugins', 'startup.listening', 'startup.ready'];
    const at = order.map((phase) => seen.indexOf(phase));
    expect(at.every((index) => index >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('随发行物的目录记下走的是结构核对', async () => {
    const { err } = await start('same');
    const catalog = phasesOf(err.lines.join('')).find((one) => one.phase === 'startup.catalog');

    expect(catalog?.fields.mode).toBe('structural');
  });

  it('不是随发行物的目录记下走的是全量校验', async () => {
    const { err } = await start('other');
    const catalog = phasesOf(err.lines.join('')).find((one) => one.phase === 'startup.catalog');

    expect(catalog?.fields.mode).toBe('full');
  });
});

describe('收场各阶段进日志', () => {
  it('七个阶段在开始之前各记一行，最后一行落在关日志之前也进了 daemon.log', async () => {
    const { daemon, home } = await start('same');
    running.splice(running.indexOf(daemon), 1);

    await daemon.stop();

    const logged = phasesOf(await readFile(daemonLogPath(home), 'utf8')).map((one) => one.phase);
    expect(logged.filter((phase) => phase.startsWith('stop.'))).toEqual([
      'stop.closeBackgroundServices',
      'stop.revokePlugins',
      'stop.sealBook',
      'stop.shutdownHost',
      'stop.restoreRoot',
      'stop.releaseLock',
      'stop.stopLogging',
    ]);
  });

  it('观察者在每一阶段开始之前被告知，与阶段本身交错', async () => {
    const calls: string[] = [];
    const stage = (name: string) => (): void => {
      calls.push(name);
    };
    const stop = createDaemonStop(
      {
        closeBackgroundServices: stage('background'),
        revokePlugins: stage('revoke'),
        sealBook: stage('seal'),
        shutdownHost: stage('host'),
        restoreRoot: stage('root'),
        releaseLock: stage('lock'),
        stopLogging: stage('logging'),
      },
      (name) => calls.push(`>${name}`),
    );

    await stop();

    expect(calls.slice(0, 4)).toEqual([
      '>closeBackgroundServices',
      'background',
      '>revokePlugins',
      'revoke',
    ]);
    expect(calls.at(-2)).toBe('>stopLogging');
  });
});
