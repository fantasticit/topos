import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_OUTPUT_DIRNAME, collectOutputDir } from '@/artifact';
import { assertConfinedPolicy, resolveSandboxPolicy, writableRootsFor } from '@core/exec/index';
import { createNodePathResolver } from '@core/node/path-resolver';
import { containsPath } from '@core/scope/index';

import { bytesOf, makeLibraryFixture, originOf, textOf, type LibraryFixture } from './support';

/**
 * design D2「发布即快照」。
 *
 * 这一条是整份设计里最容易被实现成引用的地方——保存一个工作区路径省事得多，
 * 而它的失效只有在用户点开下载、东西已经不在了的时候才被发现。因此本文件的
 * 用例全部**在发布之后动原文件**：改、删、换成目录，产物一律不得随之改变。
 *
 * **走的是收录器这条路**（此前走的是 `publishFromWorkspace`，随工具契约改动退役）。
 * 换过来不是凑合：工具契约改成「模型给内容、工具决定落点」之后，**收录器是唯一
 * 还从盘上读文件的发布路径**，因此"发布之后原文件怎么变"这个问题只在它这里成立。
 * 它也是唯一处理得了任意字节的那一条——`artifact_publish` 收的是字符串。
 */
let fixture: LibraryFixture | undefined;

afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

/** 扫一遍交付目录，返回收录到的第一件。 */
async function collectOne(one: LibraryFixture) {
  const [collected] = (
    await collectOutputDir({
      library: one.library,
      fs: one.fs,
      dir: path.join(one.root, DEFAULT_OUTPUT_DIRNAME),
      origin: originOf(),
    })
  ).collected;
  return collected?.artifact;
}

describe('产物快照：发布之后原文件怎么变都与它无关', () => {
  it('原文件被改写后，产物取回的仍是发布那一刻的字节', async () => {
    fixture = makeLibraryFixture('mutate');
    fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/report.txt`, '第一版');
    const artifact = await collectOne(fixture);

    fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/report.txt`, '第二版：完全不同的内容，长度也不一样');

    expect(textOf(await fixture.library.fetch(artifact?.id ?? ''))).toBe('第一版');
    expect(artifact?.bytes).toBe(bytesOf('第一版').byteLength);
  });

  it('原文件被删掉后产物仍然取得回来——这正是「稳定」的全部意思', async () => {
    fixture = makeLibraryFixture('delete');
    fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/data.bin`, '交付物');
    const artifact = await collectOne(fixture);

    fixture.remove(`${DEFAULT_OUTPUT_DIRNAME}/data.bin`);

    expect(fs.existsSync(path.join(fixture.root, DEFAULT_OUTPUT_DIRNAME, 'data.bin'))).toBe(false);
    expect(textOf(await fixture.library.fetch(artifact?.id ?? ''))).toBe('交付物');
  });

  it('产物记录不含工作区路径：留下路径就等于留下一个会失效的引用', async () => {
    fixture = makeLibraryFixture('no-path');
    fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/deep/nested/thing.dat`, 'x');

    const artifact = await collectOne(fixture);

    expect(artifact?.name).toBe('deep/nested/thing.dat');
    expect(JSON.stringify(artifact)).not.toContain(fixture.root);
    expect(JSON.stringify(await fixture.records())).not.toContain(fixture.root);
  });

  it('内容进了内容寻址存储：定位符能直接取回逐字节一致的内容', async () => {
    fixture = makeLibraryFixture('addressed');
    // 含非法 UTF-8 序列的字节：经 UTF-8 往返会被换成替换字符，逐字节比较立刻露馅。
    const raw = new Uint8Array([0x00, 0xff, 0xfe, 0x41, 0x80]);
    fixture.file(`${DEFAULT_OUTPUT_DIRNAME}/raw.bin`, raw);

    const artifact = await collectOne(fixture);

    expect([...(await fixture.blobs.get(artifact?.locator ?? ''))]).toEqual([...raw]);
    expect([...(await fixture.library.fetch(artifact?.id ?? ''))]).toEqual([...raw]);
  });
});

describe('内容摘要去重', () => {
  it('两次发布同样的内容只占一份存储，但产生两条各自独立的产物记录', async () => {
    fixture = makeLibraryFixture('dedupe');
    const content = bytesOf('一模一样的内容');

    const first = await fixture.library.publish({
      content,
      name: 'a.txt',
      origin: originOf({ runId: 'run-1' }),
    });
    const second = await fixture.library.publish({
      content,
      name: 'b.txt',
      origin: originOf({ runId: 'run-2' }),
    });

    const stored = await fixture.blobs.list?.();
    expect(stored?.length).toBe(1);
    expect(first.id).not.toBe(second.id);
    expect(first.digest).toBe(second.digest);
    expect([first.name, second.name]).toEqual(['a.txt', 'b.txt']);
  });

  it('不同内容不去重，各占一份', async () => {
    fixture = makeLibraryFixture('distinct');

    await fixture.library.publish({ content: bytesOf('甲'), name: 'a', origin: originOf() });
    await fixture.library.publish({ content: bytesOf('乙'), name: 'b', origin: originOf() });

    expect((await fixture.blobs.list?.())?.length).toBe(2);
  });

  it('摘要是内容的函数，与名称、时间、溯源都无关', async () => {
    fixture = makeLibraryFixture('digest');

    const first = await fixture.library.publish({
      content: bytesOf('同'),
      name: '甲.txt',
      origin: originOf({ sessionId: 's1', runId: 'r1' }),
    });
    fixture.clock += 86_400_000;
    const second = await fixture.library.publish({
      content: bytesOf('同'),
      name: '乙.txt',
      origin: originOf({ sessionId: 's2', runId: 'r2' }),
    });

    expect(second.digest).toBe(first.digest);
    expect(second.createdAt).toBeGreaterThan(first.createdAt);
  });
});

describe('溯源', () => {
  it('记录会话、运行、工作项、工具与产生方式五项，缺一不可回溯', async () => {
    fixture = makeLibraryFixture('origin');

    const artifact = await fixture.library.publish({
      content: bytesOf('x'),
      name: 'r.txt',
      origin: {
        sessionId: 'sess-42',
        runId: 'run-42',
        workItemId: 'work-7',
        tool: 'artifact_publish',
        via: 'publish',
      },
    });

    expect(artifact.origin).toEqual({
      sessionId: 'sess-42',
      runId: 'run-42',
      workItemId: 'work-7',
      tool: 'artifact_publish',
      via: 'publish',
    });
    const looked = await fixture.library.get(artifact.id);
    expect(looked.kind === 'available' ? looked.entry.artifact.origin.runId : undefined).toBe(
      'run-42',
    );
  });

  it('溯源随索引落盘，换一个实例读出来仍在——它不是内存里的装饰', async () => {
    fixture = makeLibraryFixture('origin-persist');
    const artifact = await fixture.library.publish({
      content: bytesOf('x'),
      name: 'r.txt',
      origin: originOf({ via: 'output-dir', tool: undefined }),
    });

    const reopened = fixture.reopen();
    const looked = await reopened.get(artifact.id);

    expect(looked.kind).toBe('available');
    expect(looked.kind === 'available' ? looked.entry.artifact.origin.via : undefined).toBe(
      'output-dir',
    );
  });

  it('产生方式只有收录、发布与重建三种，且必须显式给出', async () => {
    fixture = makeLibraryFixture('via');

    await expect(
      fixture.library.publish({
        content: bytesOf('x'),
        name: 'r.txt',
        origin: { sessionId: 's', runId: 'r', via: 'guessed' as never },
      }),
    ).rejects.toThrow(/via/);
  });
});

describe('受限进程碰不到产物存储区', () => {
  it('资料库与对象库都不在沙箱可写范围内（复用同一套策略判定）', () => {
    fixture = makeLibraryFixture('sandbox');
    const { policy } = resolveSandboxPolicy({
      workspaceRoot: fixture.root,
      resolver: createNodePathResolver(),
      deploymentMode: 'workspace-write',
      sessionId: 'sess-1',
    });

    // 只要「临时区有哪些」这一个宿主事实——`writableRootsFor` 从来只读它，
    // 收窄之后工具面也调得动同一个函数（那正是 fs 与 bash 共用一份可写根的落点）。
    const roots = writableRootsFor(assertConfinedPolicy(policy), { tempDirs: [] });

    expect(roots).toEqual([fixture.root]);
    expect(roots.some((root) => containsPath(root, fixture?.libraryDir ?? ''))).toBe(false);
    expect(roots.some((root) => containsPath(root, fixture?.blobsDir ?? ''))).toBe(false);
  });

  it('连最宽的受限模式也够不着：资料库是工作区目录的兄弟，不是它的子孙', () => {
    fixture = makeLibraryFixture('sandbox-wide');
    const { policy } = resolveSandboxPolicy({
      workspaceRoot: fixture.root,
      resolver: createNodePathResolver(),
      deploymentMode: 'workspace-write',
      sessionId: 'sess-1',
      extraWritableRoots: [path.join(fixture.root, 'scratch')],
    });

    // 只要「临时区有哪些」这一个宿主事实——`writableRootsFor` 从来只读它，
    // 收窄之后工具面也调得动同一个函数（那正是 fs 与 bash 共用一份可写根的落点）。
    const roots = writableRootsFor(assertConfinedPolicy(policy), { tempDirs: [] });

    expect(roots.some((root) => containsPath(root, fixture?.libraryDir ?? ''))).toBe(false);
  });
});
