/**
 * 清空资料目录：只删这份资料目录里的东西，目录本身留着；目标不在插件自己的数据目录之下、
 * 或仍有浏览器进程在用它时一律拒绝，什么都不删。用的是真实文件系统上的临时目录。
 */
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { wipeProfile } from '@/kernel/profile-wipe.js';

let root: string;
let dataDir: string;
let profileDir: string;
const noProcesses = async () => [];

async function seed(dir: string) {
  await mkdir(path.join(dir, 'Default', 'Network'), { recursive: true });
  await writeFile(path.join(dir, 'Default', 'Network', 'Cookies'), 'cookies');
  await writeFile(path.join(dir, 'Local State'), '{}');
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-browser-automation-wipe-'));
  dataDir = path.join(root, 'data');
  profileDir = path.join(dataDir, 'profile');
  await seed(profileDir);
  await writeFile(path.join(dataDir, 'settings.json'), '{"revision":1}');
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('清空资料目录', () => {
  it('删掉目录里的全部内容，目录本身与数据目录里的其他文件留着', async () => {
    await wipeProfile({ profileDir, dataDir, list: noProcesses });
    expect(await readdir(profileDir)).toEqual([]);
    expect(await readdir(dataDir)).toEqual(['profile', 'settings.json']);
  });

  it('资料目录还不存在（从没启动过）：算成功，不创建任何东西', async () => {
    await rm(profileDir, { recursive: true });
    await wipeProfile({ profileDir, dataDir, list: noProcesses });
    expect(await readdir(dataDir)).toEqual(['settings.json']);
  });

  it('目录里指向外面的符号链接只删链接，外面的文件不动', async () => {
    const outside = path.join(root, 'outside');
    await seed(outside);
    await symlink(outside, path.join(profileDir, 'link'));
    await wipeProfile({ profileDir, dataDir, list: noProcesses });
    expect(await readdir(profileDir)).toEqual([]);
    expect(await readFile(path.join(outside, 'Local State'), 'utf8')).toBe('{}');
  });

  it.each([
    ['数据目录本身', () => dataDir],
    ['数据目录的上级', () => root],
    ['数据目录之外的同级目录', () => path.join(root, 'elsewhere')],
    ['只是名字前缀相同的目录', () => `${dataDir}-other`],
    ['用 .. 绕出去的路径', () => path.join(dataDir, 'profile', '..', '..', 'elsewhere')],
  ])('目标是%s：拒绝，什么都不删', async (_name, target) => {
    await seed(path.join(root, 'elsewhere'));
    await seed(`${dataDir}-other`);
    await expect(
      wipeProfile({ profileDir: target(), dataDir, list: noProcesses }),
    ).rejects.toThrow();
    expect(await readdir(profileDir)).toEqual(['Default', 'Local State']);
    expect(await readdir(path.join(root, 'elsewhere'))).toEqual(['Default', 'Local State']);
    expect(await readdir(`${dataDir}-other`)).toEqual(['Default', 'Local State']);
    expect(await readdir(dataDir)).toEqual(['profile', 'settings.json']);
  });

  it('资料目录是指向数据目录之外的符号链接：拒绝，那边的内容不动', async () => {
    const outside = path.join(root, 'outside');
    await seed(outside);
    await rm(profileDir, { recursive: true });
    await symlink(outside, profileDir);
    await expect(wipeProfile({ profileDir, dataDir, list: noProcesses })).rejects.toThrow();
    expect(await readdir(outside)).toEqual(['Default', 'Local State']);
  });

  it('仍有浏览器进程在用这份资料目录：拒绝，什么都不删', async () => {
    const asked: string[] = [];
    await expect(
      wipeProfile({
        profileDir,
        dataDir,
        list: async (dir) => {
          asked.push(dir);
          return [4321];
        },
      }),
    ).rejects.toThrow();
    expect(asked).toEqual([profileDir]);
    expect(await readdir(profileDir)).toEqual(['Default', 'Local State']);
  });
});
