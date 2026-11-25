import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, readFile, stat } from 'node:fs/promises';
import { tmpdir, cpus, platform, release } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { gzipSync } from 'node:zlib';
import { createLocalEventStore } from '../../../packages/topos-core/src/store/local/event-store.ts';

const root = await mkdtemp(path.join(tmpdir(), 'topos-performance-'));
const rows: object[] = [];
async function timed(name: string, task: () => Promise<unknown>) {
  const start = performance.now();
  const result = await task();
  rows.push({ name, ms: performance.now() - start, result });
}
try {
  const store = createLocalEventStore<string>({ root: path.join(root, 'events') });
  await timed('store-append-5000x1KiB', () =>
    store.append(
      'sample',
      Array.from({ length: 5000 }, () => 'x'.repeat(1024)),
    ),
  );
  const reader = createLocalEventStore<string>({ root: path.join(root, 'events') });
  await timed('store-cold-lastSeq', () => reader.lastSeq('sample'));
  await timed('store-warm-lastSeq-100', async () => {
    let seq = 0;
    for (let i = 0; i < 100; i++) {
      seq = await reader.lastSeq('sample');
    }
    return seq;
  });
  await store.append('sample', ['tail']);
  await timed('store-tail-read-after-5000', async () => {
    const values = [];
    for await (const row of reader.read('sample', 5000)) {
      values.push(row);
    }
    return values;
  });
  const startup = [];
  for (let i = 0; i < 9; i++) {
    const start = performance.now();
    const output = execFileSync(
      process.execPath,
      ['packages/topos-cli/bin/topos.mjs', '--version'],
      {
        encoding: 'utf8',
        timeout: 15000,
        env: { ...process.env, TOPOS_HOME: path.join(root, 'home') },
      },
    );
    startup.push({ ms: performance.now() - start, output: output.trim() });
  }
  startup.sort((a, b) => a.ms - b.ms);
  rows.push({ name: 'cli-version-process-startup', medianMs: startup[4].ms, samples: startup });
  const dist = 'packages/topos-app/dist';
  const manifest = JSON.parse(await readFile(path.join(dist, '.vite/manifest.json'), 'utf8'));
  const entry = Object.keys(manifest).find((key) => manifest[key].isEntry)!;
  const visited = new Set<string>();
  const walk = (key: string): void => {
    if (visited.has(key)) {
      return;
    }
    visited.add(key);
    for (const dep of manifest[key].imports ?? []) {
      walk(dep);
    }
  };
  walk(entry);
  const staticJs = [];
  for (const key of visited) {
    const file = manifest[key].file;
    if (file.endsWith('.js')) {
      const content = await readFile(path.join(dist, file));
      staticJs.push({
        file,
        bytes: (await stat(path.join(dist, file))).size,
        gzip: gzipSync(content).length,
      });
    }
  }
  rows.push({ name: 'app-static-entry-js', entry, files: staticJs });
  process.stdout.write(
    `${JSON.stringify(
      {
        environment: {
          node: process.version,
          platform: platform(),
          release: release(),
          cpu: cpus()[0]?.model,
        },
        rows,
      },
      null,
      2,
    )}\n`,
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
