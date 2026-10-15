/**
 * 打包门禁：发行目录里的每一件原生二进制都必须是目标平台的格式与架构。
 *
 * ## 为什么要有这一道
 *
 * 交叉打包实测撞到过：在 macOS 上打 Windows 包，`plugin-catalog/node_modules` 里装的是
 * darwin-arm64 的 sharp 与 koffi（Mach-O），对应的 win32-x64 版本一件都没有。包打得出来、
 * 装得上、测试全绿——用户那边依赖原生模块的插件一激活就失败，凡经进程监督器起子进程的插件都起不来。
 * 此前唯一的格式检查只看 Node 本体那一个文件（`assertNodeBinaryFormat`），铺进来的其余
 * 几万个文件没有任何一处在看。
 *
 * ## 判据只看文件头，不看名字
 *
 * `.node` 可能是 Mach-O、PE 或 ELF，`.dylib` / `.dll` / `.so` 也都只是约定；名字骗得了人，
 * 魔数骗不了。因此逐个文件读头部：Mach-O（含 universal）、PE（`MZ` 且 `e_lfanew` 处真有
 * `PE\0\0`）、ELF。三者之外的文件不是原生二进制，不归这道门管。
 *
 * 架构也一并核：x86_64 目标里混进 arm64 的 Mach-O 同样是「装得上、起不来」。
 */
import { open, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

/** 头部读这么多就够判格式与架构（PE 的 `e_lfanew` 指向更远处时另读）。 */
const HEAD_BYTES = 256;

const MACHO_CPU = Object.freeze({ 0x0100000c: 'arm64', 0x01000007: 'x64' });
const PE_MACHINE = Object.freeze({ 0x8664: 'x64', 0xaa64: 'arm64', 0x014c: 'ia32' });
const ELF_MACHINE = Object.freeze({ 0x3e: 'x64', 0xb7: 'arm64', 0x03: 'ia32' });

/** 三元组 → 期望的可执行格式与架构。 */
export function expectedBinaryOf(triple) {
  const cpu = triple.startsWith('aarch64') ? 'arm64' : 'x64';
  if (triple.includes('windows')) {
    return { format: 'pe', cpu };
  }
  return { format: triple.includes('darwin') ? 'macho' : 'elf', cpu };
}

async function readAt(file, length, position) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead);
}

function machOThin(head) {
  const magicLe = head.readUInt32LE(0);
  if (magicLe === 0xfeedfacf || magicLe === 0xfeedface) {
    return { format: 'macho', cpus: [MACHO_CPU[head.readUInt32LE(4)] ?? 'unknown'] };
  }
  const magicBe = head.readUInt32BE(0);
  if (magicBe === 0xfeedfacf || magicBe === 0xfeedface) {
    return { format: 'macho', cpus: [MACHO_CPU[head.readUInt32BE(4)] ?? 'unknown'] };
  }
  return undefined;
}

/**
 * universal（fat）Mach-O 与 Java class 文件同用 `cafebabe`。Java 在第 4–7 字节放版本号
 * （主版本 ≥ 45），fat 头在那里放架构数（实际不超过个位数），以此区分。
 * 64 位 fat 头用 `cafebabf`（Java 不用），每个架构条目 32 字节而不是 20 字节。
 */
function machOFat(head) {
  if (head.length < 8) {
    return undefined;
  }
  const magic = head.readUInt32BE(0);
  if (magic !== 0xcafebabe && magic !== 0xcafebabf) {
    return undefined;
  }
  const stride = magic === 0xcafebabf ? 32 : 20;
  const count = head.readUInt32BE(4);
  if (count === 0 || count > 20) {
    return undefined;
  }
  const cpus = [];
  for (let index = 0; index < count && 8 + index * stride + 4 <= head.length; index += 1) {
    cpus.push(MACHO_CPU[head.readUInt32BE(8 + index * stride)] ?? 'unknown');
  }
  return { format: 'macho', cpus };
}

async function portableExecutable(file, head) {
  if (head.length < 0x40 || head[0] !== 0x4d || head[1] !== 0x5a) {
    return undefined;
  }
  const offset = head.readUInt32LE(0x3c);
  const header = await readAt(file, 6, offset);
  if (header.length < 6 || header.readUInt32BE(0) !== 0x50450000) {
    return undefined;
  }
  return { format: 'pe', cpus: [PE_MACHINE[header.readUInt16LE(4)] ?? 'unknown'] };
}

function elf(head) {
  if (head.length < 20 || head.readUInt32BE(0) !== 0x7f454c46) {
    return undefined;
  }
  const machine = head[5] === 2 ? head.readUInt16BE(18) : head.readUInt16LE(18);
  return { format: 'elf', cpus: [ELF_MACHINE[machine] ?? 'unknown'] };
}

/** 读文件头判定原生二进制格式；不是原生二进制返回 `undefined`。 */
export async function nativeBinaryKindOf(filePath) {
  const file = await open(filePath, 'r');
  try {
    const head = await readAt(file, HEAD_BYTES, 0);
    if (head.length < 4) {
      return undefined;
    }
    return machOThin(head) ?? machOFat(head) ?? elf(head) ?? (await portableExecutable(file, head));
  } finally {
    await file.close();
  }
}

async function* filesUnder(root) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      yield* filesUnder(full);
    } else if (entry.isFile()) {
      yield full;
    }
  }
}

/** 一个根下的全部文件；根本身是文件就只有它，不存在则为空（调用方决定扫哪些）。 */
async function filesOf(root) {
  let info;
  try {
    info = await stat(root);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  if (info.isFile()) {
    return [root];
  }
  const files = [];
  for await (const file of filesUnder(root)) {
    files.push(file);
  }
  return files;
}

/** 扫一组目录或文件，列出与目标格式 / 架构不符的原生二进制。 */
export async function foreignNativeBinaries(roots, triple) {
  const want = expectedBinaryOf(triple);
  const foreign = [];
  for (const root of roots) {
    for (const file of await filesOf(root)) {
      const kind = await nativeBinaryKindOf(file);
      if (kind !== undefined && (kind.format !== want.format || !kind.cpus.includes(want.cpu))) {
        foreign.push({ file, format: kind.format, cpus: kind.cpus });
      }
    }
  }
  return foreign;
}

const FORMAT_LABEL = Object.freeze({ pe: 'PE', macho: 'Mach-O', elf: 'ELF' });

/**
 * 门禁本体：有一件不符就抛，列出前若干件。
 */
export async function assertNativeBinariesMatchTarget(roots, triple) {
  const foreign = await foreignNativeBinaries(roots, triple);
  if (foreign.length === 0) {
    return;
  }
  const want = expectedBinaryOf(triple);
  const listed = foreign
    .slice(0, 10)
    .map((one) => `  ${one.file}（${FORMAT_LABEL[one.format]} ${one.cpus.join('+')}）`)
    .join('\n');
  throw new Error(
    `目标 ${triple} 要 ${FORMAT_LABEL[want.format]} ${want.cpu} 的原生二进制，发行目录里有 ` +
      `${foreign.length} 件不符：\n${listed}\n` +
      '这样的包打得出来、装得上，到目标机器上一加载就失败。交叉打包前先让 pnpm 装上目标平台的' +
      '可选依赖（根 package.json 的 pnpm.supportedArchitectures），并确认铺包按目标三元组取料。',
  );
}
