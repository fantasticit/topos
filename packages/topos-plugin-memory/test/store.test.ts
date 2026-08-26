/**
 * 记忆接缝与零依赖存储（tasks 1.1 ~ 1.7）。
 *
 * 这里钉的七件事，每一件都是"少了它记忆就退化成一个没人敢信的抽屉"的性质：
 *
 *  1. 四级作用域各自写得进、读得出；**会话级与运行级一个字节都不进长期存储**；
 *  2. **跨工作区读取被拒绝**（spec 的验收点）——一条都不返回，且码是 `scope-forbidden`；
 *  3. **用户级记忆跨工作区可见**——与上一条恰成对照。两条一起才说清边界在哪：
 *     缺了第 3 条，一个"什么都不返回"的实现就能把第 2 条蒙混过去；
 *  4. **内容是人能读、能改的文本**：用例真的去改那个文件（加一行 / 改一行 / 删一行），
 *     下次读取立刻生效。这是"零依赖 + 可手工修改"的全部意义；
 *  5. 换一个 store 实例重新读盘，结论逐条相同——不带一个字节的进程内状态；
 *  6. 未配置任何外部服务时写入与读取照常工作，且模块只依赖存储接缝；
 *  7. **落盘的记录坏了显式报错**（`corrupt-record`），不静默跳过——静默跳过会让一次
 *     数据事故表现为"记忆莫名其妙少了几条"，而那没人能靠读日志发现。
 *
 * 用真的临时目录 + `createLocalDocStore`：内存假货能让第 4、5 条无条件通过，
 * 而那两条正是最需要被证明的。
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_MEMORY_FILE,
  createMemoryStore,
  type FourScopeMemoryStore,
  type MemoryDocStore,
} from '@/store';
import { MemoryError, type MemoryErrorCode } from '@/types';
import { createAgentHomeLayout, type AgentHomeLayout } from '@core/scope/home';
import { createLocalDocStore } from '@core/store/local/doc-store';
import type { DocStore } from '@core/store/types';

const USER = 'u1';
const WS_A = 'ws-a';
const WS_B = 'ws-b';
/** 固定时钟：`at` 因此可比对，"逐条相同"才不是靠时间戳恰好一样。 */
const NOW = 1_700_000_000_000;

const homes: string[] = [];

let home = '';
let layout: AgentHomeLayout;
let docs: DocStore;
let storeA: FourScopeMemoryStore;
let storeB: FourScopeMemoryStore;

function openStore(workspaceId: string, over: MemoryDocStore = docs): FourScopeMemoryStore {
  return createMemoryStore({
    docs: over,
    workspaceId,
    userMemoryDir: layout.user(USER).memoryDir,
    workspaceMemoryDir: layout.workspace(USER, workspaceId).memory,
    now: () => NOW,
  });
}

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), 'topos-memory-'));
  homes.push(home);
  layout = createAgentHomeLayout(home);
  docs = createLocalDocStore({ root: home });
  storeA = openStore(WS_A);
  storeB = openStore(WS_B);
});

afterEach(async () => {
  await Promise.all(homes.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const userFile = (): string => path.join(layout.user(USER).memoryDir, DEFAULT_MEMORY_FILE);

async function readUserFile(): Promise<string> {
  return readFile(userFile(), 'utf8');
}

/** 直接以文本编辑器的方式改文件——这正是 spec 说的"用户打开记忆存储文件"。 */
async function writeUserFile(contents: string): Promise<void> {
  await mkdir(path.dirname(userFile()), { recursive: true });
  await writeFile(userFile(), contents, 'utf8');
}

async function expectMemoryError(action: Promise<unknown>, code: MemoryErrorCode): Promise<string> {
  const caught = await action.then(
    (value) => {
      throw new Error(`预期抛 ${code}，却返回了 ${JSON.stringify(value)}`);
    },
    (error: unknown) => error,
  );
  expect(caught).toBeInstanceOf(MemoryError);
  expect((caught as MemoryError).code).toBe(code);
  return (caught as MemoryError).message;
}

/** 整个 AGENT_HOME 里落了什么字节。"没进长期存储"要数字节，不是数字段。 */
async function allBytes(): Promise<string> {
  const keys = await docs.list('');
  const parts = await Promise.all(keys.map(async (key) => (await docs.read(key)) ?? ''));
  return `${keys.join('\n')}\n${parts.join('\n')}`;
}

describe('记忆接缝/四级作用域', () => {
  it('用户、工作区、会话、运行四级各自写得进、读得出', async () => {
    await storeA.write({ scope: 'user', text: '喜欢简短的回答', source: 'model' });
    await storeA.write({ scope: 'workspace', text: '本项目用 pnpm', tags: ['构建'] });
    await storeA.write({ scope: 'session', text: '这轮在查一个回归' });
    await storeA.write({ scope: 'run', text: '第 3 步失败过一次' });

    expect(await storeA.list('user')).toEqual([
      { id: expect.any(String), scope: 'user', text: '喜欢简短的回答', source: 'model', at: NOW },
    ]);
    expect(await storeA.list('workspace')).toEqual([
      {
        id: expect.any(String),
        scope: 'workspace',
        text: '本项目用 pnpm',
        tags: ['构建'],
        at: NOW,
      },
    ]);
    expect((await storeA.list('session')).map((record) => record.text)).toEqual([
      '这轮在查一个回归',
    ]);
    expect((await storeA.list('run')).map((record) => record.text)).toEqual(['第 3 步失败过一次']);
  });

  it('会话级与运行级不落长期存储，也活不过 store 实例', async () => {
    await storeA.write({ scope: 'user', text: '长期的这条要落盘' });
    await storeA.write({ scope: 'session', text: '会话级的这条不该落盘' });
    await storeA.write({ scope: 'run', text: '运行级的这条不该落盘' });

    const bytes = await allBytes();
    expect(bytes).toContain('长期的这条要落盘');
    expect(bytes).not.toContain('会话级的这条不该落盘');
    expect(bytes).not.toContain('运行级的这条不该落盘');

    const restarted = openStore(WS_A, createLocalDocStore({ root: home }));
    expect(await restarted.list('session')).toEqual([]);
    expect(await restarted.list('run')).toEqual([]);
    expect((await restarted.list('user')).map((record) => record.text)).toEqual([
      '长期的这条要落盘',
    ]);
  });

  it('运行级记忆随作用域结束消失，长期记忆不受影响', async () => {
    await storeA.write({ scope: 'run', text: '本次运行的临时结论' });
    await storeA.write({ scope: 'user', text: '这条要留着' });

    storeA.forgetEphemeral('run');

    expect(await storeA.list('run')).toEqual([]);
    expect((await storeA.list('user')).map((record) => record.text)).toEqual(['这条要留着']);
    await expectMemoryError(
      Promise.resolve().then(() => (storeA.forgetEphemeral as (scope: string) => void)('user')),
      'invalid-input',
    );
  });
});

describe('记忆接缝/工作区是命名空间边界', () => {
  it('在工作区甲的会话里检索限定于工作区乙的记忆，被拒且一条都不返回', async () => {
    await storeB.write({ scope: 'workspace', text: '乙工作区的记忆' });
    await storeA.write({ scope: 'workspace', text: '甲工作区的记忆' });

    const message = await expectMemoryError(storeA.list('workspace', WS_B), 'scope-forbidden');
    expect(message).toContain(WS_B);
    // 乙的记忆确实在盘上、确实读得出——"什么都没返回"因此不能靠"根本没有数据"蒙混。
    expect((await storeB.list('workspace')).map((record) => record.text)).toEqual([
      '乙工作区的记忆',
    ]);
    expect((await storeA.list('workspace')).map((record) => record.text)).toEqual([
      '甲工作区的记忆',
    ]);
  });

  it('会话级同样以工作区为命名空间：限定到别的工作区一样被拒', async () => {
    await storeA.write({ scope: 'session', text: '甲的会话记忆' });
    await expectMemoryError(storeA.list('session', WS_B), 'scope-forbidden');
    await expectMemoryError(storeA.remove('workspace', 'anything', WS_B), 'scope-forbidden');
  });

  it('用户级记忆跨工作区可见，不受工作区限制', async () => {
    await storeA.write({ scope: 'user', text: '用户级：说中文' });

    expect((await storeB.list('user')).map((record) => record.text)).toEqual(['用户级：说中文']);
    // 用户级不以工作区为命名空间，因此限定一个别的工作区也不构成越权读。
    expect((await storeA.list('user', WS_B)).map((record) => record.text)).toEqual([
      '用户级：说中文',
    ]);
    // 对照：工作区级不跨工作区。
    await storeA.write({ scope: 'workspace', text: '工作区级：只属于甲' });
    expect(await storeB.list('workspace')).toEqual([]);
  });
});

describe('记忆接缝/内容是人能读、能改的文本', () => {
  it('落盘就是一行一条的 jsonl，正文原样可见', async () => {
    await storeA.write({ scope: 'user', text: '第一条' });
    await storeA.write({ scope: 'user', text: '第二条' });

    const lines = (await readUserFile()).split('\n').filter((line) => line !== '');
    expect(lines).toHaveLength(2);
    expect(lines.map((line) => (JSON.parse(line) as { text: string }).text)).toEqual([
      '第一条',
      '第二条',
    ]);
  });

  it('用户手工追加一行，下次检索立刻生效', async () => {
    await storeA.write({ scope: 'user', text: '模型写的那条' });
    await writeUserFile(`${await readUserFile()}{"text":"我自己加的一条"}\n`);

    const records = await storeA.list('user');
    expect(records.map((record) => record.text)).toEqual(['模型写的那条', '我自己加的一条']);
    // 没有 id 的一行必定是人手敲的：来源标成 user，并补一个稳定的标识，
    // 否则"可手工修改"就要求用户自己发明一个不重复的 id。
    expect(records[1]?.source).toBe('user');
    expect(records[1]?.id).not.toBe(records[0]?.id);
    expect(records[1]?.id.length).toBeGreaterThan(0);
  });

  it('用户手工改一行的正文，下次检索读到的就是新的', async () => {
    await storeA.write({ scope: 'user', text: '写错了的内容' });
    await writeUserFile((await readUserFile()).replace('写错了的内容', '改对了的内容'));

    expect((await storeA.list('user')).map((record) => record.text)).toEqual(['改对了的内容']);
  });

  it('用户从管理界面修改一条时原位更新，标识与相邻记录保持不变', async () => {
    const edited = await storeA.write({
      scope: 'user',
      text: '旧内容',
      tags: ['旧标签'],
      source: 'model',
      at: NOW - 1,
    });
    const kept = await storeA.write({ scope: 'user', text: '相邻记录' });

    const updated = await storeA.update('user', edited.id, {
      text: '用户修订后的完整内容',
      tags: ['偏好', '已核对'],
      source: 'user',
      at: NOW,
    });

    expect(updated).toEqual({
      id: edited.id,
      scope: 'user',
      text: '用户修订后的完整内容',
      tags: ['偏好', '已核对'],
      source: 'user',
      at: NOW,
    });
    expect(await storeA.list('user')).toEqual([updated, kept]);
    expect((await readUserFile()).split('\n').filter((line) => line !== '')).toHaveLength(2);
  });

  it('无标识记录在编辑期间发生行位移时拒绝更新，不覆盖当前位置的另一条记录', async () => {
    const original = '{"text":"第一条"}\n{"text":"准备编辑的第二条"}\n';
    await writeUserFile(original);
    const target = (await storeA.list('user'))[1];
    expect(target).toBeDefined();
    const shifted = `{"text":"后来插入的新记录"}\n${original}`;
    await writeUserFile(shifted);

    const updated = await storeA.update('user', target?.id ?? '', {
      text: '界面里的修改不应覆盖别的记录',
      source: 'user',
    });

    expect(updated).toBeNull();
    expect(await readUserFile()).toBe(shifted);
  });

  it('无标识记录首次更新后改用正式标识，旧正文不再留在文件里', async () => {
    await writeUserFile('{"text":"secret-old-value"}\n');
    const target = (await storeA.list('user'))[0];
    expect(target).toBeDefined();

    const updated = await storeA.update('user', target?.id ?? '', {
      text: '已移除旧内容',
      source: 'user',
    });

    expect(updated?.id).not.toBe(target?.id);
    expect(await readUserFile()).not.toContain('secret-old-value');
    expect(await storeA.list('user')).toEqual([updated]);
  });

  it('无标识记录在重新创建存储接缝后仍得到同一临时标识', async () => {
    await writeUserFile('{"text":"手工写入且尚未保存"}\n');
    const before = (await storeA.list('user'))[0];

    const restarted = openStore(WS_A, createLocalDocStore({ root: home }));
    const after = (await restarted.list('user'))[0];

    expect(after?.id).toBe(before?.id);
  });

  it('用户手工删掉一行，那条记忆就没了', async () => {
    await storeA.write({ scope: 'user', text: '留下的' });
    await storeA.write({ scope: 'user', text: '要删的' });
    const kept = (await readUserFile())
      .split('\n')
      .filter((line) => line !== '' && !line.includes('要删的'));
    await writeUserFile(`${kept.join('\n')}\n`);

    expect((await storeA.list('user')).map((record) => record.text)).toEqual(['留下的']);
  });

  it('remove 是物理删除而不是墓碑——与用户删掉那一行是同一件事', async () => {
    const first = await storeA.write({ scope: 'user', text: '要删掉的这条' });
    await storeA.write({ scope: 'user', text: '要保留的那条' });

    expect(await storeA.remove('user', first.id)).toBe(true);
    const raw = await readUserFile();
    expect(raw).not.toContain('要删掉的这条');
    expect(raw).not.toContain(first.id);
    expect(raw.split('\n').filter((line) => line !== '')).toHaveLength(1);
    expect((await storeA.list('user')).map((record) => record.text)).toEqual(['要保留的那条']);
    expect(await storeA.remove('user', first.id)).toBe(false);
  });

  it('同一目录下多个 jsonl 一起读得到——用户可以自己分文件', async () => {
    await storeA.write({ scope: 'user', text: '默认文件里的' });
    await writeFile(
      path.join(layout.user(USER).memoryDir, 'preferences.jsonl'),
      '{"text":"我另开一个文件写的"}\n',
      'utf8',
    );

    expect((await storeA.list('user')).map((record) => record.text)).toEqual([
      '默认文件里的',
      '我另开一个文件写的',
    ]);
  });
});

describe('记忆接缝/重启与零依赖', () => {
  it('换一个 store 实例重新读盘，结论逐条相同', async () => {
    await storeA.write({ scope: 'user', text: '用户级', tags: ['甲', '乙'], source: 'model' });
    await storeA.write({ scope: 'workspace', text: '工作区级', at: 42 });
    const before = {
      user: await storeA.list('user'),
      workspace: await storeA.list('workspace'),
    };

    const restarted = openStore(WS_A, createLocalDocStore({ root: home }));
    expect(await restarted.list('user')).toEqual(before.user);
    expect(await restarted.list('workspace')).toEqual(before.workspace);
    expect(before.workspace[0]?.at).toBe(42);
  });

  it('未配置任何外部服务的空环境里，写入与读取照常工作', async () => {
    const bare = await mkdtemp(path.join(tmpdir(), 'topos-memory-bare-'));
    homes.push(bare);
    const bareLayout = createAgentHomeLayout(bare);
    const store = createMemoryStore({
      docs: createLocalDocStore({ root: bare }),
      workspaceId: WS_A,
      userMemoryDir: bareLayout.user(USER).memoryDir,
      workspaceMemoryDir: bareLayout.workspace(USER, WS_A).memory,
    });

    const written = await store.write({ scope: 'user', text: '零依赖也写得进' });
    expect((await store.list('user')).map((record) => record.id)).toEqual([written.id]);
  });

  it('模块只依赖存储接缝：不 import node: 内置，也不 import 第三方包', async () => {
    const source = await readFile(path.join(process.cwd(), 'src', 'store.ts'), 'utf8');
    const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1] ?? '');
    expect(specifiers.length).toBeGreaterThan(0);
    /*
     * `@topos/core` 是**唯一**允许的非相对 import，且只取 `DocKey` / `DocStore` 两个
     * **类型**——编译后整条擦除，运行时没有这条边。外置之前它写的是 `../store/types.js`，
     * 同一件事换了个写法。放行它不等于放宽这条纪律：`node:` 内置与任何第三方
     * （检索库、存储客户端）照样一个都不许进，那才是这条用例守着的东西。
     */
    expect(specifiers.filter((name) => !name.startsWith('.') && name !== '@topos/core')).toEqual(
      [],
    );
  });
});

describe('记忆接缝/坏记录显式报错', () => {
  it('非法 JSON 的一行报 corrupt-record，且不静默交出其余记录', async () => {
    await storeA.write({ scope: 'user', text: '好的那条' });
    await writeUserFile(`${await readUserFile()}这一行不是 JSON\n`);

    const message = await expectMemoryError(storeA.list('user'), 'corrupt-record');
    // 报错要说得出是哪个文件的第几行，否则"记忆坏了"这句话没法处置。
    expect(message).toContain('2');
    expect(message).toContain(DEFAULT_MEMORY_FILE);
  });

  it.each([
    ['缺正文', '{"id":"x"}'],
    ['正文不是字符串', '{"id":"x","text":42}'],
    ['正文是空白', '{"id":"x","text":"   "}'],
    ['不是对象', '["文本"]'],
    ['来源是未知取值', '{"id":"x","text":"a","source":"somebody"}'],
    ['时间不是数字', '{"id":"x","text":"a","at":"昨天"}'],
    ['标签不是字符串数组', '{"id":"x","text":"a","tags":[1]}'],
    ['标识为空串', '{"id":"","text":"a"}'],
  ])('%s 的一行报 corrupt-record', async (_label, line) => {
    await writeUserFile(`${line}\n`);
    await expectMemoryError(storeA.list('user'), 'corrupt-record');
  });

  it('同一作用域出现重复标识报 corrupt-record——remove 不能靠猜', async () => {
    await writeUserFile('{"id":"dup","text":"甲"}\n{"id":"dup","text":"乙"}\n');
    await expectMemoryError(storeA.list('user'), 'corrupt-record');
  });

  it('空行与末尾换行不是损坏：人手编辑留下的空行照常跳过', async () => {
    await writeUserFile('\n{"id":"a","text":"第一条"}\n\n\n{"id":"b","text":"第二条"}\n\n');
    expect((await storeA.list('user')).map((record) => record.text)).toEqual(['第一条', '第二条']);
  });
});

describe('记忆接缝/写入校验', () => {
  it('空正文写不进去', async () => {
    await expectMemoryError(storeA.write({ scope: 'user', text: '   ' }), 'invalid-input');
    expect(await storeA.list('user')).toEqual([]);
  });

  it('未知作用域写不进去，也读不出来', async () => {
    const write = storeA.write({
      scope: 'nowhere',
      text: 'x',
    } as unknown as Parameters<FourScopeMemoryStore['write']>[0]);
    await expectMemoryError(write, 'invalid-input');
    await expectMemoryError(storeA.list('nowhere' as unknown as 'user'), 'invalid-input');
  });

  it('调用方指定的标识必须唯一，撞了就拒绝而不是覆盖', async () => {
    await storeA.write({ scope: 'user', id: 'fixed', text: '先来的' });
    await expectMemoryError(
      storeA.write({ scope: 'user', id: 'fixed', text: '后到的' }),
      'invalid-input',
    );
    expect((await storeA.list('user')).map((record) => record.text)).toEqual(['先来的']);
  });

  it('并发写入不互相顶掉：读改写被串行化', async () => {
    await Promise.all(
      ['一', '二', '三', '四', '五'].map((text) => storeA.write({ scope: 'user', text })),
    );
    expect((await storeA.list('user')).map((record) => record.text).sort()).toEqual([
      '一',
      '三',
      '二',
      '五',
      '四',
    ]);
  });

  it('两个 store 实例并发更新不同记录时，两次修改都保留', async () => {
    const key = `${layout.user(USER).memoryDir}/${DEFAULT_MEMORY_FILE}`;
    const state = new Map([[key, '{"id":"left","text":"左-旧"}\n{"id":"right","text":"右-旧"}\n']]);
    const interleavingDocs: MemoryDocStore = {
      async list(prefix) {
        return [...state.keys()].filter((candidate) => candidate.startsWith(`${prefix}/`));
      },
      read(target) {
        const snapshot = state.get(target) ?? null;
        return Promise.resolve().then(() => snapshot);
      },
      write(target, text) {
        return Promise.resolve().then(() => {
          state.set(target, text);
        });
      },
    };
    const first = openStore(WS_A, interleavingDocs);
    const second = openStore(WS_A, interleavingDocs);

    await Promise.all([
      first.update('user', 'left', { text: '左-新' }),
      second.update('user', 'right', { text: '右-新' }),
    ]);

    expect((await first.list('user')).map((record) => record.text)).toEqual(['左-新', '右-新']);
  });
});
