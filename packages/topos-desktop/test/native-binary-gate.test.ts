/**
 * 打包门禁：发行目录里的原生二进制按**文件头**核对目标平台。
 *
 * 夹具全是合成的头部字节，不依赖本机装了哪些原生包；名字故意起得有误导性
 * （Mach-O 叫 `.dll`、PE 叫 `.png`、文本叫 `.node`），证明判据不看文件名。
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { buildSidecar } from '../scripts/build-sidecar.mjs';
import {
  assertNativeBinariesMatchTarget,
  foreignNativeBinaries,
  nativeBinaryKindOf,
} from '../scripts/native-binary-gate.mjs';

const scratch: string[] = [];

afterEach(async () => {
  await Promise.all(
    scratch.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'topos-native-gate-'));
  scratch.push(dir);
  return dir;
}

const MACHO_CPU = { arm64: 0x0100000c, x64: 0x01000007 } as const;
const PE_MACHINE = { arm64: 0xaa64, x64: 0x8664 } as const;
const ELF_MACHINE = { arm64: 0xb7, x64: 0x3e } as const;

function machO(cpu: keyof typeof MACHO_CPU): Buffer {
  const bytes = Buffer.alloc(64);
  bytes.writeUInt32LE(0xfeedfacf, 0);
  bytes.writeUInt32LE(MACHO_CPU[cpu], 4);
  return bytes;
}

function fatMachO(cpus: readonly (keyof typeof MACHO_CPU)[], wide = false): Buffer {
  // 64 位 fat 头（cafebabf）每个架构条目 32 字节，32 位的是 20 字节。
  const stride = wide ? 32 : 20;
  const bytes = Buffer.alloc(8 + cpus.length * stride + 16);
  bytes.writeUInt32BE(wide ? 0xcafebabf : 0xcafebabe, 0);
  bytes.writeUInt32BE(cpus.length, 4);
  cpus.forEach((cpu, index) => bytes.writeUInt32BE(MACHO_CPU[cpu], 8 + index * stride));
  return bytes;
}

function pe(cpu: keyof typeof PE_MACHINE): Buffer {
  const bytes = Buffer.alloc(0x80);
  bytes.write('MZ', 0, 'latin1');
  bytes.writeUInt32LE(0x40, 0x3c);
  bytes.writeUInt32BE(0x50450000, 0x40);
  bytes.writeUInt16LE(PE_MACHINE[cpu], 0x44);
  return bytes;
}

function elf(cpu: keyof typeof ELF_MACHINE): Buffer {
  const bytes = Buffer.alloc(64);
  bytes.writeUInt32BE(0x7f454c46, 0);
  bytes[4] = 2;
  bytes[5] = 1;
  bytes.writeUInt16LE(ELF_MACHINE[cpu], 18);
  return bytes;
}

function javaClass(): Buffer {
  const bytes = Buffer.alloc(16);
  bytes.writeUInt32BE(0xcafebabe, 0);
  bytes.writeUInt32BE(0x00000034, 4);
  return bytes;
}

async function put(root: string, relative: string, bytes: Buffer | string): Promise<string> {
  const file = path.join(root, ...relative.split('/'));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes);
  return file;
}

describe('按文件头认原生二进制', () => {
  it.each([
    ['Mach-O arm64', machO('arm64'), { format: 'macho', cpus: ['arm64'] }],
    ['universal Mach-O', fatMachO(['x64', 'arm64']), { format: 'macho', cpus: ['x64', 'arm64'] }],
    [
      '64 位 fat 头的 universal Mach-O',
      fatMachO(['x64', 'arm64'], true),
      { format: 'macho', cpus: ['x64', 'arm64'] },
    ],
    [
      '三个架构的 64 位 fat 头（末项超过 64 字节也要读到）',
      fatMachO(['x64', 'x64', 'arm64'], true),
      { format: 'macho', cpus: ['x64', 'x64', 'arm64'] },
    ],
    ['PE x64', pe('x64'), { format: 'pe', cpus: ['x64'] }],
    ['ELF arm64', elf('arm64'), { format: 'elf', cpus: ['arm64'] }],
  ])('%s', async (_label, bytes, kind) => {
    const file = await put(await tempDir(), 'misleading.png', bytes);
    expect(await nativeBinaryKindOf(file)).toEqual(kind);
  });

  it.each([
    [
      '以 MZ 开头的文本',
      Buffer.from('MZ is not a PE header, just text that happens to start so.\n'),
    ],
    ['Java class（同用 cafebabe）', javaClass()],
    ['空文件', Buffer.alloc(0)],
  ])('%s 不算原生二进制', async (_label, bytes) => {
    const file = await put(await tempDir(), 'fake.node', bytes);
    expect(await nativeBinaryKindOf(file)).toBeUndefined();
  });
});

describe('发行目录扫描', () => {
  it('Windows 目标里混进的 Mach-O 被揪出来，哪怕它叫 .dll、藏在深层 node_modules', async () => {
    const root = await tempDir();
    await put(root, 'sidecar/node_modules/koffi-win32-x64/koffi.node', pe('x64'));
    const intruder = await put(
      root,
      'plugin-catalog/node_modules/@img/sharp-darwin-arm64/lib/sharp.dll',
      machO('arm64'),
    );
    await put(root, 'plugin-catalog/packages/p/dist/plugin.js', 'export {};\n');

    const foreign = await foreignNativeBinaries(
      [path.join(root, 'sidecar'), path.join(root, 'plugin-catalog')],
      'x86_64-pc-windows-msvc',
    );

    expect(foreign.map((one) => one.file)).toEqual([intruder]);
  });

  it('格式对、架构不对同样拦：x64 目标里的 arm64 PE、arm64 目标里只含 x64 的 Mach-O', async () => {
    const root = await tempDir();
    await put(root, 'win/a.node', pe('arm64'));
    await put(root, 'mac/a.node', machO('x64'));

    expect(
      await foreignNativeBinaries([path.join(root, 'win')], 'x86_64-pc-windows-msvc'),
    ).toHaveLength(1);
    expect(
      await foreignNativeBinaries([path.join(root, 'mac')], 'aarch64-apple-darwin'),
    ).toHaveLength(1);
  });

  it.each([
    ['x86_64-pc-windows-msvc', pe('x64')],
    ['aarch64-apple-darwin', fatMachO(['x64', 'arm64'])],
    ['x86_64-apple-darwin', machO('x64')],
    ['x86_64-unknown-linux-gnu', elf('x64')],
  ])('%s：全是目标格式时放行', async (triple, bytes) => {
    const root = await tempDir();
    await put(root, 'node_modules/native/binding.node', bytes);
    await put(root, 'node_modules/native/index.js', 'module.exports = 1;\n');

    await expect(assertNativeBinariesMatchTarget([root], triple)).resolves.toBeUndefined();
  });

  it('有一件不符就整体拒绝；不存在的根跳过', async () => {
    const root = await tempDir();
    await put(root, 'catalog/node_modules/x/x.node', elf('x64'));

    await expect(
      assertNativeBinariesMatchTarget(
        [path.join(root, 'catalog'), path.join(root, 'missing')],
        'aarch64-apple-darwin',
      ),
    ).rejects.toThrow(/x\.node/u);
  });
});

describe('buildSidecar 的接线', () => {
  it('把目标三元组交给 catalog 铺设，并在铺完后对整个发行目录过门禁', async () => {
    const root = await tempDir();
    const sidecarDir = path.join(root, 'sidecar');
    const pluginCatalogDir = path.join(root, 'plugin-catalog');
    const catalogTriples: string[] = [];

    await expect(
      buildSidecar('x86_64-pc-windows-msvc', '/tmp/node.exe', {
        binariesDir: path.join(root, 'binaries'),
        env: { TOPOS_NODE_VERSION: 'v22.17.0' },
        sidecarDir,
        pluginCatalogDir,
        stageSidecar: async () => {
          await put(sidecarDir, 'node_modules/koffi-win32-x64/koffi.node', pe('x64'));
        },
        // 演一次「按构建机取料」：catalog 里放进一件 darwin-arm64 的原生模块。
        stagePluginCatalog: async (_dir: string, triple: string) => {
          catalogTriples.push(triple);
          await put(
            pluginCatalogDir,
            'node_modules/@img/sharp-darwin-arm64/s.node',
            machO('arm64'),
          );
        },
        stageNodeBinary: async () => put(root, 'binaries/topos-host.exe', pe('x64')),
      }),
    ).rejects.toThrow(/sharp-darwin-arm64/u);
    expect(catalogTriples).toEqual(['x86_64-pc-windows-msvc']);
  });

  it('铺出来全是目标格式时照常完成，并写下构建信息', async () => {
    const root = await tempDir();
    const sidecarDir = path.join(root, 'sidecar');
    await mkdir(sidecarDir, { recursive: true });

    await buildSidecar('x86_64-pc-windows-msvc', '/tmp/node.exe', {
      binariesDir: path.join(root, 'binaries'),
      env: { TOPOS_NODE_VERSION: 'v22.17.0' },
      sidecarDir,
      pluginCatalogDir: path.join(root, 'plugin-catalog'),
      stageSidecar: async () => undefined,
      stagePluginCatalog: async () => {
        await put(root, 'plugin-catalog/node_modules/@img/sharp-win32-x64/s.node', pe('x64'));
      },
      stageNodeBinary: async () => put(root, 'binaries/topos-host.exe', pe('x64')),
    });

    const stamp = JSON.parse(await readFile(path.join(sidecarDir, 'sidecar.json'), 'utf8')) as {
      triple: string;
    };
    expect(stamp.triple).toBe('x86_64-pc-windows-msvc');
  });
});
