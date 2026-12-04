import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { selectNativeDependencies } from '../scripts/stage-native-dependencies.mjs';

// Windows 无法在临时文件上保存 Unix 执行位。夹具记录本次真实 chmod 的执行位，
// 原生 macOS 用例继续读取真实权限。
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  const executableModes = new Map<string, number>();
  return {
    ...fs,
    chmod: async (file: string, mode: number) => {
      await fs.chmod(file, mode);
      if (process.platform === 'win32') {
        executableModes.set(file, mode & 0o111);
      }
    },
    stat: async (file: string) => {
      const info = await fs.stat(file);
      info.mode |= executableModes.get(file) ?? 0;
      return info;
    },
  };
});

const foreignMac = `darwin-${process.arch === 'arm64' ? 'x64' : 'arm64'}`;
it.each([foreignMac, 'win32-x64'])('铺包仅保留目标 %s 的原生运行文件', async (target) => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-native-selection-'));
  const dependency = path.join(root, 'node_modules', 'node-pty');
  try {
    for (const folder of [
      `prebuilds/${foreignMac}`,
      'prebuilds/win32-x64',
      'deps/winpty',
      'build/Release',
    ]) {
      await mkdir(path.join(dependency, folder), { recursive: true });
      await writeFile(path.join(dependency, folder, 'native.node'), folder);
      if (folder === `prebuilds/${foreignMac}`) {
        const header = Buffer.alloc(32);
        header.writeUInt32LE(0xfeedfacf, 0);
        header.writeUInt32LE(foreignMac.endsWith('x64') ? 0x01000007 : 0x0100000c, 4);
        await writeFile(path.join(dependency, folder, 'spawn-helper'), header);
      }
    }
    await mkdir(path.join(dependency, 'lib'), { recursive: true });
    await writeFile(path.join(dependency, 'lib', 'index.js'), 'exports.ready = true;');
    await selectNativeDependencies(root, target);
    expect(await readdir(path.join(dependency, 'prebuilds'))).toEqual([target]);
    expect(await readFile(path.join(dependency, 'prebuilds', target, 'native.node'), 'utf8')).toBe(
      `prebuilds/${target}`,
    );
    expect(await readFile(path.join(dependency, 'lib', 'index.js'), 'utf8')).toBe(
      'exports.ready = true;',
    );
    await expect(readdir(path.join(dependency, 'deps'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readdir(path.join(dependency, 'build'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('缺目标原生文件时拒绝铺包，保留原文件供诊断', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-native-missing-'));
  try {
    await mkdir(path.join(root, 'node_modules', 'node-pty', 'prebuilds', 'win32-x64'), {
      recursive: true,
    });
    await expect(selectNativeDependencies(root, 'darwin-arm64')).rejects.toThrow();
    expect(await readdir(path.join(root, 'node_modules', 'node-pty', 'prebuilds'))).toEqual([
      'win32-x64',
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.runIf(process.platform === 'darwin')(
  '只读产物验收拒绝 0644 helper，不自动修复产物',
  async () => {
    const { chmod, copyFile, stat } = await import('node:fs/promises');
    const { assertPtyArtifact } = await import('../scripts/pty-artifact-gate.mjs');
    const root = await mkdtemp(path.join(tmpdir(), 'topos-helper-gate-'));
    try {
      const helper = path.join(root, 'spawn-helper');
      // Node 本体提供真实的本机 Mach-O；验收必须在尝试创建 PTY 前因权限拒绝。
      await copyFile(process.execPath, helper);
      await chmod(helper, 0o644);
      await expect(assertPtyArtifact(root, 'darwin-arm64', root)).rejects.toThrow();
      expect((await stat(helper)).mode & 0o111).toBe(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

it.runIf(process.platform === 'darwin')(
  '本机真实依赖从 0644 铺设后能创建 PTY；封存后再损坏被门禁拒绝',
  async () => {
    const { chmod, cp } = await import('node:fs/promises');
    const { createRequire } = await import('node:module');
    const { assertPtyArtifact } = await import('../scripts/pty-artifact-gate.mjs');
    const root = await mkdtemp(path.join(tmpdir(), 'topos-helper-real-'));
    try {
      const require = createRequire(path.resolve('../topos-plugin-node-api/package.json'));
      const source = path.dirname(require.resolve('node-pty/package.json'));
      const dependency = path.join(root, 'node_modules', 'node-pty');
      await cp(source, dependency, { recursive: true });
      const directory = path.join(dependency, 'prebuilds', `${process.platform}-${process.arch}`);
      await chmod(path.join(directory, 'spawn-helper'), 0o644);
      await selectNativeDependencies(root, `${process.platform}-${process.arch}`);
      await assertPtyArtifact(root, `${process.platform}-${process.arch}`, directory);
      await chmod(path.join(directory, 'spawn-helper'), 0o644);
      await expect(
        assertPtyArtifact(root, `${process.platform}-${process.arch}`, directory),
      ).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
