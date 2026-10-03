import { describe, expect, it } from 'vitest';

import { createNodeProcessSupervisor } from '@/node/supervisor.js';

describe('身份无关的 Node 进程监督器', () => {
  it('由调用方裁决程序路径，并在父程序退出后清理完整进程树', async () => {
    const resolved: string[] = [];
    const supervisor = createNodeProcessSupervisor({
      resolveProgram(command) {
        resolved.push(command);
        return Promise.resolve(process.execPath);
      },
    });
    const chunks: Buffer[] = [];
    const script = `
      const { spawn } = require('node:child_process');
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
        stdio: 'ignore', windowsHide: true
      });
      process.stdout.write(String(child.pid));
      child.unref();
      process.exitCode = 7;
    `;
    try {
      const child = await supervisor.launch({
        command: 'fixture-command',
        args: ['-e', script],
        cwd: process.cwd(),
        env: Object.fromEntries(
          Object.entries(process.env).filter(
            (entry): entry is [string, string] => entry[1] !== undefined,
          ),
        ),
        stdout: (bytes) => chunks.push(Buffer.from(bytes)),
        stderr: () => undefined,
      });
      const exit = await child.exited;
      expect(resolved).toEqual(['fixture-command']);
      expect(exit.code).toBe(7);
      const descendant = Number(Buffer.concat(chunks).toString());
      await expect
        .poll(() => {
          try {
            process.kill(descendant, 0);
            return true;
          } catch {
            return false;
          }
        })
        .toBe(false);
    } finally {
      await supervisor.dispose();
    }
  });
});
