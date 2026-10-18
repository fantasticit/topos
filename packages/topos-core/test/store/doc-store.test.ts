import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { StoreError, createLocalDocStore } from '@/store';

/**
 * `DocStore` 是存储的第三个面：**可变的具名小文档**。
 * 另外两个面都不建模它——追加流改不了已写入的内容，内容寻址的键随内容变化，
 * `workspace.json` 这种"名字固定、内容会变"的东西在它们那里没有稳定的名字。
 *
 * 本节的重点不是"能读能写"，而是**原子性**与**键的安全性**：
 * 配置文件写坏比日志写坏致命得多，日志坏一行还能续写，清单坏一半就是工作区打不开。
 */
let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-doc-store-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** 目录里残留的临时文件——原子写的中间态绝不该被留下。 */
async function temporaries(dir: string): Promise<string[]> {
  const names = await readdir(dir).catch(() => [] as string[]);
  return names.filter((name) => name.endsWith('.tmp'));
}

describe('store/DocStore 读写与存在性', () => {
  it('写入后按同一个键读回逐字一致的内容', async () => {
    const store = createLocalDocStore({ root });
    const contents = `${JSON.stringify({ version: 1, id: 'w1' }, null, 2)}\n`;

    await store.write('workspace.json', contents);

    expect(await store.read('workspace.json')).toBe(contents);
    expect(await store.exists('workspace.json')).toBe(true);
  });

  it('文档不存在时读到 null 且 exists 为 false，而不是抛错', async () => {
    const store = createLocalDocStore({ root });

    expect(await store.read('missing.json')).toBeNull();
    expect(await store.exists('missing.json')).toBe(false);
  });

  it('多级键自动建目录，不需要调用方先造路径', async () => {
    const store = createLocalDocStore({ root });

    await store.write('users/u1/profile.json', '{"uid":"u1"}');

    expect(await readFile(path.join(root, 'users', 'u1', 'profile.json'), 'utf8')).toBe(
      '{"uid":"u1"}',
    );
    expect(await store.read('users/u1/profile.json')).toBe('{"uid":"u1"}');
  });

  it('root 之内的绝对路径与等价相对键指向同一份文档', async () => {
    // scope 层的 AgentHomeLayout 直接产出绝对路径，两种写法必须归一，
    // 否则同一份 workspace.json 会因为调用方的写法不同而变成两份。
    const store = createLocalDocStore({ root });

    await store.write(path.join(root, 'users', 'u1', 'profile.json'), 'A');

    expect(await store.read('users/u1/profile.json')).toBe('A');
  });

  it('重复写入后写胜，读到的是最后一次的完整内容', async () => {
    const store = createLocalDocStore({ root });

    await store.write('doc.json', '{"n":1}');
    await store.write('doc.json', '{"n":2}');

    expect(await store.read('doc.json')).toBe('{"n":2}');
  });
});

describe('store/DocStore 删除', () => {
  it('删除已存在的文档返回 true，此后读到 null', async () => {
    const store = createLocalDocStore({ root });
    await store.write('doc.json', 'x');

    expect(await store.delete('doc.json')).toBe(true);
    expect(await store.read('doc.json')).toBeNull();
  });

  it('删除不存在的文档返回 false 而不抛错——删除是幂等的', async () => {
    const store = createLocalDocStore({ root });

    expect(await store.delete('never-existed.json')).toBe(false);
  });
});

/**
 * **写入时刻这一位**：它是"这份文档是什么时候来的"唯一的来源。
 *
 * 没有它，任何按时间排的清单都只能退回名字的字典序——而名字是随机 uuid 时，
 * 字典序与时间毫无关系。会话列表实测就是这么乱的：归档一条之后整份列表重列，
 * 用户刚建的那条掉到最下面。
 */
describe('store/DocStore 元信息', () => {
  it('写入后 stat 报得出字节数与写入时刻', async () => {
    const store = createLocalDocStore({ root });
    const before = Date.now();
    await store.write('doc.json', '{"a":1}');

    const info = await store.stat?.('doc.json');

    expect(info?.bytes).toBe(7);
    // 时刻取的是盘上的时间，与 `Date.now()` 之间有毫秒级的取整差异，因此留一秒余量。
    expect(info?.createdAt).toBeGreaterThanOrEqual(before - 1000);
    expect(info?.createdAt).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it('文档不存在时是 undefined 而不是抛错——与 read 返回 null 同构', async () => {
    const store = createLocalDocStore({ root });

    expect(await store.stat?.('never-existed.json')).toBeUndefined();
  });

  it('先写的那份创建时刻更早：清单据此排得出「最近创建的在最前」', async () => {
    const store = createLocalDocStore({ root });

    await store.write('zzz-first.json', 'x');
    // 文件系统的时间戳粒度在某些卷上是毫秒甚至更粗；隔开一点才验得出先后。
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    await store.write('aaa-second.json', 'x');

    const first = await store.stat?.('zzz-first.json');
    const second = await store.stat?.('aaa-second.json');

    expect(first?.createdAt).toBeLessThan(second?.createdAt ?? 0);
  });
});

describe('store/DocStore 原子写', () => {
  it('并发写同一文档时结果是其中某一次的完整内容，绝不出现两次内容的拼接', async () => {
    // 这是原子性唯一能被外部观测到的形态：允许丢更新（后写胜），不允许写出半截。
    const store = createLocalDocStore({ root });
    const first = 'a'.repeat(200_000);
    const second = 'b'.repeat(200_000);

    await Promise.all([store.write('doc.txt', first), store.write('doc.txt', second)]);

    const observed = await store.read('doc.txt');
    expect([first, second]).toContain(observed);
    expect(await temporaries(root)).toEqual([]);
  });

  it('写入过程中的临时文件在成功后不残留', async () => {
    const store = createLocalDocStore({ root });

    await store.write('doc.txt', 'x'.repeat(1000));

    expect(await readdir(root)).toEqual(['doc.txt']);
  });

  /**
   * **权限位是这一层的事，不是调用方的事。**
   *
   * `DocStore` 的根典型取值是 `AGENT_HOME`，里面躺着会话日志全文、各插件落盘的个人
   * 事实、以及宿主存的模型档案（含明文密钥）。缺省权限（0666 & ~umask，多数机器上
   * 0644）意味着同机任何一个用户都读得到这些东西。
   *
   * 收紧只能落在**创建的那一刻**：调用方事后 `chmod` 有一个真实的窗口——原子替换
   * 之后、chmod 之前文件已经可读；而 `DocStore` 是接缝，调用方也不该假设背后是
   * 本地文件系统。
   *
   * Windows 上 POSIX 权限位没有对应语义（`stat` 报的是模拟值），故只在别处断言。
   */
  it.skipIf(process.platform === 'win32')('文档以 0600 创建：同机其他用户读不到', async () => {
    const store = createLocalDocStore({ root });

    await store.write('secret.json', '{"apiKey":"sk-real"}');

    const mode = (await stat(path.join(root, 'secret.json'))).mode & 0o777;
    expect(mode.toString(8)).toBe('600');
  });

  it('写入失败时旧内容原封不动，且不残留临时文件', async () => {
    const store = createLocalDocStore({ root });
    await store.write('kept.json', '{"keep":true}');
    // 目标位置被一个目录占住：rename 必然失败，用它把失败路径逼出来。
    await mkdir(path.join(root, 'blocked.json'), { recursive: true });

    await expect(store.write('blocked.json', 'x')).rejects.toThrow();

    expect(await store.read('kept.json')).toBe('{"keep":true}');
    expect(await temporaries(root)).toEqual([]);
  });
});

describe('store/DocStore 枚举', () => {
  /** 造一组跨层级的文档，用来把「递归」与「命名空间而非字符串前缀」两条语义分开验证。 */
  async function seed(store: ReturnType<typeof createLocalDocStore>): Promise<void> {
    await store.write('experts/a.json', '1');
    await store.write('experts/b.json', '2');
    await store.write('experts/nested/c.json', '3');
    // 名字以 experts 开头但不是它的子命名空间：字符串前缀匹配会把它错误地带出来。
    await store.write('experts-archive/old.json', '4');
    await store.write('workspace.json', '5');
  }

  it('递归列出前缀命名空间下的全部文档，含子层级', async () => {
    const store = createLocalDocStore({ root });
    await seed(store);

    expect(await store.list('experts')).toEqual([
      'experts/a.json',
      'experts/b.json',
      'experts/nested/c.json',
    ]);
  });

  it('兄弟命名空间不会被带出来——前缀是命名空间，不是字符串前缀', async () => {
    const store = createLocalDocStore({ root });
    await seed(store);

    expect(await store.list('experts')).not.toContain('experts-archive/old.json');
  });

  it('返回的是可直接回读的完整键，不是相对名', async () => {
    // 返回相对名会逼调用方自己拼 `prefix + '/' + name`——而键是不透明的，
    // 不透明的东西不该由调用方拼装。完整键让 list → read 直接闭环。
    const store = createLocalDocStore({ root });
    await seed(store);

    const keys = await store.list('experts');
    const contents = await Promise.all(keys.map((key) => store.read(key)));

    expect(contents).toEqual(['1', '2', '3']);
  });

  it('缺省前缀与空前缀都指根命名空间，列出全部文档', async () => {
    const store = createLocalDocStore({ root });
    await seed(store);

    expect(await store.list()).toEqual([
      'experts-archive/old.json',
      'experts/a.json',
      'experts/b.json',
      'experts/nested/c.json',
      'workspace.json',
    ]);
    expect(await store.list('')).toEqual(await store.list());
  });

  it('键按字典序升序返回：目录顺序在各文件系统上并不一致，不排序就会偶发漂移', async () => {
    const store = createLocalDocStore({ root });
    for (const name of ['z.json', 'a.json', 'm.json']) {
      await store.write(`ns/${name}`, name);
    }

    const keys = await store.list('ns');

    expect(keys).toEqual([...keys].sort());
    expect(keys).toEqual(['ns/a.json', 'ns/m.json', 'ns/z.json']);
  });

  it('前缀不存在时返回空数组——「没有」是正常状态，与 read 返回 null 同构', async () => {
    const store = createLocalDocStore({ root });
    await seed(store);

    expect(await store.list('never/existed')).toEqual([]);
  });

  it('前缀恰好是一份文档时返回空数组：它是命名空间，不是那份文档本身', async () => {
    const store = createLocalDocStore({ root });
    await seed(store);

    expect(await store.list('workspace.json')).toEqual([]);
  });

  it('根内绝对形态的前缀与相对形态等价，且返回的键一律是相对形态', async () => {
    // scope 层的 AgentHomeLayout 产出的是绝对路径，两种写法必须归一到同一个命名空间。
    const store = createLocalDocStore({ root });
    await seed(store);

    expect(await store.list(path.join(root, 'experts'))).toEqual(await store.list('experts'));
  });

  it('原子写留下的临时文件不出现在枚举里——它的键不稳定，内容还可能是半截', async () => {
    const store = createLocalDocStore({ root });
    await store.write('ns/doc.json', 'ok');
    await writeFile(
      path.join(root, 'ns', 'doc.json.6f9619ff-8b86-d011-b42d-00cf4fc964ff.tmp'),
      'half',
      'utf8',
    );

    expect(await store.list('ns')).toEqual(['ns/doc.json']);
  });

  it('目录本身不是文档，不会作为键出现', async () => {
    const store = createLocalDocStore({ root });
    await mkdir(path.join(root, 'ns', 'empty-dir'), { recursive: true });
    await store.write('ns/doc.json', 'ok');

    expect(await store.list('ns')).toEqual(['ns/doc.json']);
  });

  it.each([
    ['含 .. 段', '../escape'],
    ['中间含 .. 段', 'a/../../escape'],
    ['含 NUL', 'a\0b'],
    ['含 . 段', 'a/./b'],
    // 空串是「根命名空间」，纯空白不是——它是一个名字为空白的段，仍属非法键。
    ['纯空白', '   '],
  ])('越界前缀（%s）被拒绝，且拒绝发生在触碰文件系统之前', async (_label, prefix) => {
    const store = createLocalDocStore({ root });

    await expect(store.list(prefix)).rejects.toBeInstanceOf(StoreError);
  });

  it('落在 root 之外的绝对前缀被拒绝，不泄露根外目录的内容', async () => {
    const outside = await mkdtemp(path.join(tmpdir(), 'topos-doc-outside-list-'));
    await writeFile(path.join(outside, 'secret.json'), 'x', 'utf8');
    const store = createLocalDocStore({ root });

    let caught: unknown = null;
    try {
      await store.list(outside);
    } catch (error) {
      caught = error;
    }

    expect((caught as StoreError | null)?.code).toBe('INVALID_DOC_KEY');
    await rm(outside, { recursive: true, force: true });
  });
});

describe('store/DocStore 键的安全性', () => {
  it.each([
    ['空串', ''],
    ['纯空白', '   '],
    ['含 NUL', 'a\0b'],
    ['含 .. 段', '../escape.json'],
    ['中间含 .. 段', 'users/../../escape.json'],
    ['含 . 段', 'users/./profile.json'],
    ['尾部分隔符造成空段', 'users/'],
  ])('%s 的键被拒绝', async (_label, key) => {
    const store = createLocalDocStore({ root });

    await expect(store.read(key)).rejects.toBeInstanceOf(StoreError);
  });

  it('根本不是字符串的键被拒绝：键常常直接来自外部 JSON，类型挡不住它', async () => {
    const store = createLocalDocStore({ root });

    await expect(store.read(42 as unknown as string)).rejects.toBeInstanceOf(StoreError);
    await expect(store.list(42 as unknown as string)).rejects.toBeInstanceOf(StoreError);
  });

  it('落在 root 之外的绝对路径被拒绝，且拒绝发生在触碰文件系统之前', async () => {
    const outside = await mkdtemp(path.join(tmpdir(), 'topos-doc-outside-'));
    const victim = path.join(outside, 'victim.json');
    await writeFile(victim, 'untouched', 'utf8');
    const store = createLocalDocStore({ root });

    let caught: unknown = null;
    try {
      await store.write(victim, 'pwned');
    } catch (error) {
      caught = error;
    }

    expect((caught as StoreError | null)?.code).toBe('INVALID_DOC_KEY');
    expect(await readFile(victim, 'utf8')).toBe('untouched');
    await rm(outside, { recursive: true, force: true });
  });

  it('非法键在四个方法上一致地被拒绝，没有哪个入口漏检', async () => {
    const store = createLocalDocStore({ root });
    const key = '../escape.json';

    await expect(store.read(key)).rejects.toBeInstanceOf(StoreError);
    await expect(store.write(key, 'x')).rejects.toBeInstanceOf(StoreError);
    await expect(store.exists(key)).rejects.toBeInstanceOf(StoreError);
    await expect(store.delete(key)).rejects.toBeInstanceOf(StoreError);
  });
});

/**
 * **BOM：Windows 上一次「另存为 UTF-8」就够把整份配置打掉。**
 *
 * Windows PowerShell 5.1 的 `Out-File -Encoding UTF8`、记事本的「UTF-8」、
 * `Export-Csv`——写出来的都是 **BOM + UTF-8**。而 Node 的 `readFile(f,'utf8')`
 * **原样保留**那三个字节，于是 `JSON.parse` 的第一个字符是 U+FEFF，当场抛错。
 *
 * 后果不是"读不出这一份"，是**整份配置被判为损坏**：`readSystemConfig` 的
 * catch 会把 `config.json` 存档成 `config.damaged.json` 并按"还没配过"启动——
 * 用户的模型配置与工作区清单一起归零，而他看到的只是一个崭新的客户端。
 *
 * 剥在这一层而不是每个 `JSON.parse` 之前：走这个面的消费者有系统配置、工作区
 * 清单、后台作业、每个插件自己的配置口袋，逐个去修必然漏，而漏掉的那个的现象
 * 与这里一模一样。**BOM 是编码标记不是内容**——把它当内容交出去，本身就是这一层
 * 没做完的工作。
 *
 * 写入侧一个字不改（Node 写 UTF-8 从不加 BOM），因此"读回来逐字一致"对我们
 * 自己写的文档仍然成立；剥掉的只可能是**别人**写进来的那三个字节。
 */
describe('store/DocStore 与 BOM', () => {
  it('别的工具写进来的 UTF-8 BOM 不进内容——JSON.parse 拿到的是干净的第一个字符', async () => {
    const store = createLocalDocStore({ root });
    const body = JSON.stringify({ version: 1, id: 'w1' }, null, 2);
    await writeFile(path.join(root, 'config.json'), `\uFEFF${body}`, 'utf8');

    const read = await store.read('config.json');

    expect(read).toBe(body);
    expect(() => JSON.parse(read ?? '')).not.toThrow();
  });

  it('内容当中的 U+FEFF 一个都不动——剥的是编码标记，不是正文里的字符', async () => {
    const store = createLocalDocStore({ root });
    // 零宽不换行空格出现在正文里是合法的（它就是个普通字符）。按"全文替换"去写这条
    // 剥离，这一条当场红——而那正是变异检验要钉住的差别。
    const body = `{"note":"a\uFEFFb"}`;
    await writeFile(path.join(root, 'inner.json'), `\uFEFF${body}`, 'utf8');

    expect(await store.read('inner.json')).toBe(body);
  });

  it('我们自己写的文档一个字节都没变：写进去什么，读出来还是什么', async () => {
    const store = createLocalDocStore({ root });
    const contents = `${JSON.stringify({ version: 1 }, null, 2)}\n`;

    await store.write('mine.json', contents);

    expect(await store.read('mine.json')).toBe(contents);
    // 盘上那份也不许被动过——剥离是读这一侧的事，不是一次静默的重写。
    expect(await readFile(path.join(root, 'mine.json'), 'utf8')).toBe(contents);
  });
});
