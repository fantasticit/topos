import { describe, expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@/node/supervisor.js';

describe('受管进程树', () => {
  it('父程序先退出仍清理后代，保留真实退出码与输出', async () => {
    const supervisor = createNodeProcessSupervisor();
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
        command: process.execPath,
        args: ['-e', script],
        cwd: process.cwd(),
        env: Object.fromEntries(
          Object.entries(process.env).filter(
            (entry): entry is [string, string] => entry[1] !== undefined,
          ),
        ),
        stdout(bytes) {
          chunks.push(Buffer.from(bytes));
        },
        stderr() {},
      });
      const exit = await child.exited;
      expect(exit.code).toBe(7);
      const descendant = Number(Buffer.concat(chunks).toString());
      expect(descendant).toBeGreaterThan(0);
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
