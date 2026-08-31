/**
 * **「上传一个压缩包，装成技能」这条路，在宿主这一侧。**
 *
 * 界面在 webview 里，手上只有一个 `File`——它说不出盘上的路径，也不该说得出。
 * 于是这条路必须是：客户端发 base64 → 宿主落到一个临时位置 → 交给 `installSkills`
 * → **不管成没成，把临时文件收掉**。
 *
 * 判据集中在三处，每一处都是踩过的：
 *
 *  1. **落点是 `<AGENT_HOME>/skills`**，不是工作区。技能跟着人走，装在工作区里的话
 *     换个工作区就得再装一遍——`run-driver.ts` 给模型的那个工具早就是这么定的，
 *     界面这条路装到别处等于同一台机器上有两个"技能在哪"。
 *  2. **临时文件必然被收掉**，成功与失败都是。失败那条更要紧：用户每传一个坏包
 *     就在 tmp 里漏一份几十 MB 的东西，而没有任何现象。
 *  3. **同名不静默覆盖**。`force` 由调用方显式给，缺省是不覆盖。
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

import { afterEach, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { HostError, isHostError } from '@/errors.js';
import type { ToposHost } from '@/host.js';

async function skillControl(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<{ installed: readonly string[] }> {
  const reply = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
  if ('error' in reply) {
    throw new HostError(
      (reply.error.data as { code?: string } | undefined)?.code ?? 'INTERNAL',
      reply.error.message,
      { rpcCode: reply.error.code },
    );
  }
  return reply.result as { installed: readonly string[] };
}
const installSkillArchive = (host: ToposHost, params: Record<string, unknown>) =>
  skillControl(host, '@topos/plugin-skill.install', params);
const installSkillFromDir = (host: ToposHost, params: Record<string, unknown>) =>
  skillControl(host, '@topos/plugin-skill.install-dir', params);

import { withHost } from './support.js';

const BLOCK = 512;

/** 造一个只有一份正文的 tar。手工写头是为了不依赖这台机器上装了哪个 `tar`。 */
function makeTar(entries: readonly { name: string; contents: string }[]): Buffer {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    const body = Buffer.from(entry.contents, 'utf8');
    const header = Buffer.alloc(BLOCK);
    header.write(entry.name, 0, 100, 'utf8');
    header.write(`${(0o644).toString(8).padStart(7, '0')}\0`, 100, 8, 'ascii');
    header.write(`${(0).toString(8).padStart(7, '0')}\0`, 108, 8, 'ascii');
    header.write(`${(0).toString(8).padStart(7, '0')}\0`, 116, 8, 'ascii');
    header.write(`${body.byteLength.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii');
    header.write(`${(0).toString(8).padStart(11, '0')}\0`, 136, 12, 'ascii');
    header.write('        ', 148, 8, 'ascii');
    header.write('0', 156, 1, 'ascii');
    header.write('ustar\0', 257, 6, 'ascii');
    header.write('00', 263, 2, 'ascii');
    let sum = 0;
    for (const byte of header) {
      sum += byte;
    }
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
    const remainder = body.byteLength % BLOCK;
    parts.push(header, body, remainder === 0 ? Buffer.alloc(0) : Buffer.alloc(BLOCK - remainder));
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(parts);
}

function tarGzBase64(entries: readonly { name: string; contents: string }[]): string {
  return gzipSync(makeTar(entries)).toString('base64');
}

/** 一份最小可用的技能：正文放在包顶层，于是技能名取包名。 */
const TOP_LEVEL = [{ name: 'SKILL.md', contents: '# 画图\n照这个画。\n' }];

const scratch: string[] = [];

afterEach(async () => {
  await Promise.all(scratch.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-host-skill-src-'));
  scratch.push(made);
  return made;
}

/** tmp 目录里此刻有哪些是这条路留下的中转目录。 */
async function stagedUploads(): Promise<string[]> {
  const entries = await readdir(os.tmpdir()).catch(() => [] as string[]);
  return entries.filter((one) => one.startsWith('topos-skill-upload-'));
}

async function skillBody(home: string, name: string): Promise<string> {
  return readFile(path.join(home, 'skills', name, 'SKILL.md'), 'utf8');
}

describe('上传压缩包装成技能', () => {
  it('落进 <AGENT_HOME>/skills，技能名取压缩包的名字', async () => {
    await withHost(async (host, home) => {
      const result = await installSkillArchive(host, {
        name: 'charts.tar.gz',
        bytes: tarGzBase64(TOP_LEVEL),
        force: false,
      });
      expect([...result.installed]).toEqual(['charts']);
      expect(await skillBody(home, 'charts')).toContain('照这个画');
    });
  });

  it('装完把中转文件收掉——每传一次就漏几十 MB 的路不能留', async () => {
    await withHost(async (host) => {
      const before = await stagedUploads();
      await installSkillArchive(host, {
        name: 'charts.tar.gz',
        bytes: tarGzBase64(TOP_LEVEL),
        force: false,
      });
      expect(await stagedUploads()).toEqual(before);
    });
  });

  /*
   * **判据是「谁拒的」，不是「拒没拒」。**
   *
   * 变异检验当场逼出来的：把本层的后缀闸门整个删掉，这条用例照样绿——因为字节流下去
   * 之后 `installSkills` 自己也认后缀，抛出的消息里同样有 `.tar.gz`。两层的消息长得像，
   * 而"控制面不信客户端"这件事恰恰只由本层守着。
   *
   * 所以断言挪到分得开的那一层：本层抛 `HostError('INVALID_PARAMS')`（RPC 码 -32602，
   * 参数非法），core 那一侧抛的是普通 `Error`（落到 -32000）。
   */
  it('后缀不认由本层当场拒（参数非法），不是让字节流下去等 core 拒', async () => {
    await withHost(async (host, home) => {
      const before = await stagedUploads();
      const error = await installSkillArchive(host, {
        name: 'charts.rar',
        bytes: tarGzBase64(TOP_LEVEL),
        force: false,
      }).then(
        () => undefined,
        (reason: unknown) => reason,
      );
      expect(isHostError(error) && error.code).toBe('INVALID_PARAMS');
      expect(isHostError(error) && error.rpcCode).toBe(-32602);
      // 说得出支持哪几种：不然用户只知道"不行"，不知道该拿什么来。
      expect(String((error as Error).message)).toMatch(/\.tar\.gz/u);
      expect(await stagedUploads()).toEqual(before);
      expect(await readdir(path.join(home, 'skills')).catch(() => [])).toEqual([]);
    });
  });

  it('坏包解不开时也把中转文件收掉', async () => {
    await withHost(async (host) => {
      const before = await stagedUploads();
      await expect(
        installSkillArchive(host, {
          name: 'charts.tar.gz',
          bytes: Buffer.from('这不是一个 gzip').toString('base64'),
          force: false,
        }),
      ).rejects.toThrow();
      expect(await stagedUploads()).toEqual(before);
    });
  });

  it('包里没有正文时，把 installSkills 那句话原样抛出去', async () => {
    await withHost(async (host) => {
      await expect(
        installSkillArchive(host, {
          name: 'charts.tar.gz',
          bytes: tarGzBase64([{ name: 'README.md', contents: '空的\n' }]),
          force: false,
        }),
      ).rejects.toThrow(/SKILL\.md/u);
    });
  });

  it('文件名里的路径段被剥掉：装出来的名字不含分隔符', async () => {
    await withHost(async (host, home) => {
      const result = await installSkillArchive(host, {
        name: '../../坏人.tar.gz',
        bytes: tarGzBase64(TOP_LEVEL),
        force: false,
      });
      expect([...result.installed]).toEqual(['坏人']);
      expect(await readdir(path.join(home, 'skills'))).toEqual(['坏人']);
    });
  });
});

describe('同名已经装过', () => {
  async function installFirst(host: Parameters<typeof installSkillArchive>[0]): Promise<void> {
    await installSkillArchive(host, {
      name: 'charts.tar.gz',
      bytes: tarGzBase64([{ name: 'SKILL.md', contents: '第一版\n' }]),
      force: false,
    });
  }

  it('不给 force 就拒绝，盘上那份纹丝不动', async () => {
    await withHost(async (host, home) => {
      await installFirst(host);
      await expect(
        installSkillArchive(host, {
          name: 'charts.tar.gz',
          bytes: tarGzBase64([{ name: 'SKILL.md', contents: '第二版\n' }]),
          force: false,
        }),
      ).rejects.toThrow(/charts/u);
      expect(await skillBody(home, 'charts')).toContain('第一版');
    });
  });

  it('显式 force 才换成新的那一份', async () => {
    await withHost(async (host, home) => {
      await installFirst(host);
      const result = await installSkillArchive(host, {
        name: 'charts.tar.gz',
        bytes: tarGzBase64([{ name: 'SKILL.md', contents: '第二版\n' }]),
        force: true,
      });
      expect([...result.installed]).toEqual(['charts']);
      expect(await skillBody(home, 'charts')).toContain('第二版');
    });
  });
});

describe('指定一个已有目录安装', () => {
  it('目录里就是正文时，技能名取目录名', async () => {
    await withHost(async (host, home) => {
      const source = path.join(await tempDir(), 'mapping');
      await mkdir(source, { recursive: true });
      await writeFile(path.join(source, 'SKILL.md'), '# 制图\n', 'utf8');
      const result = await installSkillFromDir(host, { source, force: false });
      expect([...result.installed]).toEqual(['mapping']);
      expect(await skillBody(home, 'mapping')).toContain('制图');
    });
  });

  /**
   * **压缩包的路径也走这一条。**
   *
   * 桌面端选压缩包从此走原生对话框（`pick_file`）拿路径，不再把内容读成 base64
   * 过控制面——那一整圈上实测出过两处毛病（消息上限对单帧形同虚设、接收 O(n²)，
   * 见 `ws.ts`），而代价随包的大小涨。
   *
   * 这一条钉的是"不必为压缩包另开一条 RPC"：`installSkills` 的 `fetchSource`
   * 本来就两种都认。少了它，那条路是不是真的通只能靠读代码断定——而本仓吃过
   * 「有实现、有导出、零调用者」的亏。
   */
  it('给的是压缩包路径时同样装得上，且技能名取包名而不是临时目录名', async () => {
    await withHost(async (host, home) => {
      const source = path.join(await tempDir(), 'charts.tar.gz');
      await writeFile(source, gzipSync(makeTar([{ name: 'SKILL.md', contents: '# 画图\n' }])));
      const result = await installSkillFromDir(host, { source, force: false });
      expect([...result.installed]).toEqual(['charts']);
      expect(await skillBody(home, 'charts')).toContain('画图');
    });
  });

  it('一个目录里带一批技能时，装上的是全部，返回的是它们的名字', async () => {
    await withHost(async (host, home) => {
      const source = await tempDir();
      for (const name of ['甲', '乙']) {
        await mkdir(path.join(source, 'skills', name), { recursive: true });
        await writeFile(path.join(source, 'skills', name, 'SKILL.md'), `# ${name}\n`, 'utf8');
      }
      const result = await installSkillFromDir(host, { source, force: false });
      expect([...result.installed].sort()).toEqual(['乙', '甲']);
      expect((await readdir(path.join(home, 'skills'))).sort()).toEqual(['乙', '甲']);
    });
  });

  it('目录不存在也不像 git 地址时，把那句话原样抛出去', async () => {
    await withHost(async (host) => {
      await expect(
        installSkillFromDir(host, {
          source: path.join(os.tmpdir(), '并不存在的目录'),
          force: false,
        }),
      ).rejects.toThrow();
    });
  });
});

describe('控制面接得上', () => {
  it('skill.install-archive 走得通，回的是装上的名字', async () => {
    await withHost(async (host, home) => {
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: '@topos/plugin-skill.install',
        params: { name: 'charts.tar.gz', bytes: tarGzBase64(TOP_LEVEL) },
      });
      expect(reply).toMatchObject({ id: 1, result: { installed: ['charts'] } });
      expect(await skillBody(home, 'charts')).toContain('照这个画');
    });
  });

  it('控制面不给 force 时缺省不覆盖——默认覆盖是绝对不能有的行为', async () => {
    await withHost(async (host, home) => {
      const params = { name: 'charts.tar.gz', bytes: tarGzBase64(TOP_LEVEL) };
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: '@topos/plugin-skill.install',
        params,
      });
      const again = (await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: '@topos/plugin-skill.install',
        params: { ...params, bytes: tarGzBase64([{ name: 'SKILL.md', contents: '第二版\n' }]) },
      })) as { error?: { message?: string } };
      expect(typeof again.error?.message).toBe('string');
      expect(await skillBody(home, 'charts')).toContain('照这个画');
    });
  });

  it('后缀不认在控制面上是「参数非法」，与 core 那一侧的失败分得开', async () => {
    await withHost(async (host) => {
      const refused = (await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: '@topos/plugin-skill.install',
        params: { name: 'charts.rar', bytes: tarGzBase64(TOP_LEVEL) },
      })) as { error?: { code?: number; message?: string } };
      expect(refused.error?.code).toBe(-32602);
      expect(refused.error?.message ?? '').toMatch(/\.zip/u);

      // 同一条路上、由 core 拒的那种（包是好的，但里面没有正文）落在另一个码上。
      const noBody = (await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 4,
        method: '@topos/plugin-skill.install',
        params: {
          name: 'charts.tar.gz',
          bytes: tarGzBase64([{ name: 'README.md', contents: '空的\n' }]),
        },
      })) as { error?: { code?: number; message?: string } };
      expect(noBody.error?.code).toBe(-32000);
      // 那句话是写给用户看的，原样过控制面，不被换成一句通用的。
      expect(noBody.error?.message ?? '').toMatch(/SKILL\.md/u);
    });
  });

  it('skill.install-dir 走得通', async () => {
    await withHost(async (host, home) => {
      const source = path.join(await tempDir(), 'mapping');
      await mkdir(source, { recursive: true });
      await writeFile(path.join(source, 'SKILL.md'), '# 制图\n', 'utf8');
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 5,
        method: '@topos/plugin-skill.install-dir',
        params: { source },
      });
      expect(reply).toMatchObject({ id: 5, result: { installed: ['mapping'] } });
      expect(await skillBody(home, 'mapping')).toContain('制图');
    });
  });
});
