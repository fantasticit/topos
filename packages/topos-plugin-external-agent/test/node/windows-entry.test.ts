import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { createNodeProcessSupervisor } from '@/node/supervisor.js';
import { capture } from '@/node/capture.js';
import { JsonLines } from '@/json-lines.js';

it.runIf(process.platform === 'win32')(
  'Windows cmd 入口可检测、双向通信并取消，路径和参数保持原样',
  async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-cmd-'));
    const directory = path.join(root, 'cli tools');
    await mkdir(directory);
    const command = path.join(directory, 'external.cmd');
    await writeFile(command, `@echo off\r\n"${process.execPath}" "%~dp0program.cjs" %*\r\n`);
    await writeFile(
      path.join(directory, 'program.cjs'),
      `
    if(process.argv.includes('--version')) { console.log('cli-version'); }
    else { require('node:readline').createInterface({input:process.stdin}).on('line', line => console.log(JSON.stringify({line,args:process.argv.slice(2),pid:process.pid}))); }
  `,
    );
    const supervisor = createNodeProcessSupervisor();
    const env = process.env as Record<string, string>;
    try {
      await expect(
        supervisor.launch({
          command,
          args: ['--model', 'safe"&&echo SHELL_INJECTION&&'],
          cwd: root,
          env,
          stdout() {},
          stderr() {},
        }),
      ).rejects.toThrow();
      expect(
        (await capture(supervisor, command, ['--version'], root, env)).stdout.toString().trim(),
      ).toBe('cli-version');
      const messages: { line: string; args: string[]; pid: number }[] = [];
      const parser = new JsonLines((value) => messages.push(value as (typeof messages)[number]));
      const child = await supervisor.launch({
        command,
        args: ['space value', 'a&b'],
        cwd: root,
        env,
        stdout: (bytes) => parser.push(bytes),
        stderr() {},
      });
      await child.write('完整输入\n');
      await expect.poll(() => messages.length).toBe(1);
      expect(messages[0]).toMatchObject({ line: '完整输入', args: ['space value', 'a&b'] });
      await child.stop();
      await expect
        .poll(() => {
          try {
            process.kill(messages[0]!.pid, 0);
            return true;
          } catch {
            return false;
          }
        })
        .toBe(false);
    } finally {
      await supervisor.dispose();
      await rm(root, { recursive: true, force: true });
    }
  },
);
