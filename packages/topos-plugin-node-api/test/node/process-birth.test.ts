import { expect, it } from 'vitest';
import { readNodeProcessBirth } from '@/node/process-birth.js';
import { createNodeProcessSupervisor } from '@/node/supervisor.js';

it.runIf(process.platform === 'darwin' || process.platform === 'linux')(
  '真实进程出生身份稳定，监督句柄退出后身份消失',
  async () => {
    const self = await readNodeProcessBirth(process.pid);
    expect(self).not.toBeNull();
    expect(await readNodeProcessBirth(process.pid)).toBe(self);
    const supervisor = createNodeProcessSupervisor({ resolveProgram: async (command) => command });
    try {
      const child = await supervisor.launch({
        command: process.execPath,
        args: ['-e', 'process.stdin.resume()'],
        cwd: process.cwd(),
        env: {},
        stdout() {},
        stderr() {},
      });
      expect(child.pid).toEqual(expect.any(Number));
      const birth = await readNodeProcessBirth(child.pid!);
      expect(birth).not.toBeNull();
      expect(birth).not.toBe(self);
      await child.stop();
      expect(await readNodeProcessBirth(child.pid!)).toBeNull();
    } finally {
      await supervisor.dispose();
    }
  },
);
