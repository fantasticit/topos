import { access, constants, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { nativeBinaryKindOf } from './native-binary-gate.mjs';

/** 只读门禁：不能在验收时修复权限，否则损坏产物也会得到通过回执。 */
export async function assertPtyArtifact(root, target, directory, runtime = process.execPath) {
  if (!target.startsWith('darwin-')) {
    return;
  }
  const helper = path.join(directory, 'spawn-helper');
  const kind = await nativeBinaryKindOf(helper);
  if (kind?.format !== 'macho' || !kind.cpus.includes(target.slice('darwin-'.length))) {
    throw new Error(`交互进程 helper 架构与目标 ${target} 不符。`);
  }
  if (((await stat(helper)).mode & 0o111) === 0) {
    throw new Error('交互进程 helper 不可执行。');
  }
  await access(helper, constants.X_OK);
  if (target !== `${process.platform}-${process.arch}`) {
    // 交叉铺设可做静态验收；真实回显必须在目标 macOS 的产物验收再次执行。
    return;
  }
  const module = createRequire(path.join(root, 'package.json')).resolve('node-pty');
  await new Promise((resolve, reject) => {
    const child = spawn(
      runtime,
      [
        '-e',
        `
      const pty = require(process.argv[1]);
      const child = pty.spawn('/bin/sh', ['-c', 'printf R26K_PTY_OK'], {
        name: 'xterm-256color', cols: 80, rows: 24, cwd: '/private/tmp', env: { PATH: '/usr/bin:/bin' }
      });
      let output = '';
      child.onData((text) => output += text);
      child.onExit((exit) => process.exit(exit.exitCode === 0 && output.includes('R26K_PTY_OK') ? 0 : 1));
    `,
        module,
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let diagnostic = '';
    child.stderr.on('data', (chunk) => {
      diagnostic = (diagnostic + chunk).slice(-4096);
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`交互进程回显验收失败（${signal ?? code}）：${diagnostic}`));
      }
    });
  });
}
