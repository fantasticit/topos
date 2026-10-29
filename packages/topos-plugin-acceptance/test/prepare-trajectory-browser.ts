import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import type { GlobalSetupContext } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    trajectoryBundleDirectory: string;
  }
}

const packages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const surfaceRoot = path.join(packages, 'topos-plugin-trajectory');
const run = promisify(execFile);

export default async function setup(project: GlobalSetupContext): Promise<() => void> {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'trajectory-embedded-'));
  const dispose = () => rmSync(directory, { recursive: true, force: true });
  try {
    await run(
      process.execPath,
      [
        path.join(packages, 'topos-plugin-acceptance/node_modules/vite/bin/vite.js'),
        'build',
        '--config',
        path.join(surfaceRoot, 'vite.surface.config.ts'),
        '--mode',
        'embedded',
        '--outDir',
        directory,
        '--logLevel',
        'silent',
      ],
      {
        cwd: surfaceRoot,
        env: { ...process.env, NODE_ENV: 'production' },
        maxBuffer: 10_000_000,
        timeout: 300_000,
      },
    );
    project.provide('trajectoryBundleDirectory', directory);
  } catch (error) {
    dispose();
    throw error;
  }
  return dispose;
}
