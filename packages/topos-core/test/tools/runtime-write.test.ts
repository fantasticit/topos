/**
 * **把 `.topos` 开放给模型写，但只开放到用户点名的那几个目录为止。**
 *
 * 用户要的是「模型能写入新条目」。这里守的是它的另一半——同一片数据根里还住着：
 *
 *  - 捆绑的 Node 入口（`<home>/bin`）与插件产物（`<home>/plugins`）：删了应用起不来；
 *  - 会话日志（`<home>/users/.../sessions`）：审计链的根，可写就等于历史可以被改；
 *  - `<home>/config.json`：**明文密钥**。
 *
 * 主保护是结构性的——可写根是一份列举出来的清单，上面这些从来没被包含进来。
 * 次保护是 `runtimeCriticalReason`，它在**构造期**拒绝一个把它们圈进去的可写根，
 * 守的是「某天有人把清单放宽」的那一天。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createNodePathResolver } from '@/node/path-resolver';
import { createAgentHomeLayout } from '@/scope/home';
import {
  ToolConfigError,
  createEditTool,
  createReadTool,
  createWriteTool,
  guardRuntimeWritePath,
  type RuntimeWriteAccess,
} from '@/tools';

import { makeFixture, type Fixture } from './support';

const RESOLVER = createNodePathResolver();

const SECRET = 'sk-绝不该被模型改到-0123456789';

let fixture: Fixture;
let home: string;
let scratch: string;
let sessionsRoot: string;
let access: RuntimeWriteAccess;

function writeUnder(absolute: string, contents: string): string {
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, contents, 'utf8');
  return absolute;
}

beforeEach(() => {
  fixture = makeFixture('runtime-write');
  home = path.join(fixture.base, 'home');
  scratch = path.join(home, 'desktop', 'scratch-a');
  fs.mkdirSync(scratch, { recursive: true });
  sessionsRoot = createAgentHomeLayout(home).workspace('local', 'w1').sessions;
  writeUnder(path.join(sessionsRoot, 's1', 'events-00000.jsonl'), '{"type":"run.started"}\n');
  writeUnder(
    path.join(home, 'config.json'),
    JSON.stringify({ models: { secrets: { p1: SECRET } } }),
  );
  writeUnder(path.join(home, 'bin', 'node'), '#!伪装的 Node\n');
  access = { agentHome: home, roots: [scratch] };
});

afterEach(() => {
  fixture.cleanup();
});

describe('模型写得进开放出来的运行时目录', () => {
  it('新建一份条目：这正是用户要的', async () => {
    const result = await createWriteTool({ runtimeWrite: access }).execute(
      { path: 'dusk/item.json', scope: 'runtime', contents: '{"id":"dusk"}\n' },
      fixture.ctx,
    );

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(path.join(scratch, 'dusk', 'item.json'), 'utf8')).toBe(
      '{"id":"dusk"}\n',
    );
  });

  it('改一份既有条目：先读后写这条约束在这条路上照样成立', async () => {
    const file = writeUnder(path.join(scratch, 'dawn', 'item.json'), '{"id":"dawn"}\n');
    const read = createReadTool({ readableRoots: [scratch] });
    const edit = createEditTool({ runtimeWrite: access });

    await read.execute({ path: file, scope: 'runtime' }, fixture.ctx);
    const result = await edit.execute(
      { path: file, scope: 'runtime', oldText: '"dawn"', newText: '"dawn-2"' },
      fixture.ctx,
    );

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toBe('{"id":"dawn-2"}\n');
  });

  it('没读过就覆盖既有条目会被拒——盲写丢掉的是它没看过的内容', async () => {
    const file = writeUnder(path.join(scratch, 'dawn', 'item.json'), '{"id":"dawn"}\n');

    const result = await createWriteTool({ runtimeWrite: access }).execute(
      { path: file, scope: 'runtime', contents: '{}\n' },
      fixture.ctx,
    );

    expect(result.ok).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toBe('{"id":"dawn"}\n');
  });
});

describe('运行时必需的文件仍然改不得', () => {
  it('删不掉也覆盖不了捆绑的 Node 入口', async () => {
    const node = path.join(home, 'bin', 'node');

    const result = await createWriteTool({ runtimeWrite: access }).execute(
      { path: node, scope: 'runtime', contents: '' },
      fixture.ctx,
    );

    expect(result.ok).toBe(false);
    expect(fs.readFileSync(node, 'utf8')).toBe('#!伪装的 Node\n');
  });

  it('改不动会话日志：审计链的根不在可写清单里', async () => {
    const log = path.join(sessionsRoot, 's1', 'events-00000.jsonl');

    const result = await createWriteTool({ runtimeWrite: access }).execute(
      { path: log, scope: 'runtime', contents: '篡改过的历史\n' },
      fixture.ctx,
    );

    expect(result.ok).toBe(false);
    expect(fs.readFileSync(log, 'utf8')).toBe('{"type":"run.started"}\n');
  });

  it('改不动明文密钥所在的系统配置', async () => {
    const config = path.join(home, 'config.json');

    const result = await createEditTool({ runtimeWrite: access }).execute(
      { path: config, scope: 'runtime', oldText: SECRET, newText: 'x' },
      fixture.ctx,
    );

    expect(result.ok).toBe(false);
    expect(fs.readFileSync(config, 'utf8')).toContain(SECRET);
  });

  it('`..` 从开放目录爬回 bin 也不行', async () => {
    const escape = path.join('..', '..', 'bin', 'node');

    const result = await createWriteTool({ runtimeWrite: access }).execute(
      { path: escape, scope: 'runtime', contents: '' },
      fixture.ctx,
    );

    expect(result.ok).toBe(false);
    expect(fs.readFileSync(path.join(home, 'bin', 'node'), 'utf8')).toBe('#!伪装的 Node\n');
  });

  it('指向 bin 的软链也不行——判定先 realpath 再比较', async () => {
    const link = path.join(scratch, 'link');
    const bin = path.join(home, 'bin');
    const windows = process.platform === 'win32';
    fs.symlinkSync(windows ? bin : path.join(bin, 'node'), link, windows ? 'junction' : 'file');

    const result = await createWriteTool({ runtimeWrite: access }).execute(
      { path: windows ? path.join('link', 'node') : 'link', scope: 'runtime', contents: '' },
      fixture.ctx,
    );

    expect(result.ok).toBe(false);
    expect(fs.readFileSync(path.join(home, 'bin', 'node'), 'utf8')).toBe('#!伪装的 Node\n');
  });

  it('拒绝时要说清「这是运行时必需的」，否则模型只会换个写法反复重试', async () => {
    const result = await createWriteTool({ runtimeWrite: access }).execute(
      { path: path.join(home, 'bin', 'node'), scope: 'runtime', contents: '' },
      fixture.ctx,
    );

    expect(result.output ?? '').toContain('运行时必需');
  });
});

describe('可写根本身要经得起检查', () => {
  it('把 `<home>/bin` 当可写根，构造期当场拒绝——这是名单被放宽的那一天要红的用例', () => {
    expect(() =>
      createWriteTool({ runtimeWrite: { agentHome: home, roots: [path.join(home, 'bin')] } }),
    ).toThrow(ToolConfigError);
  });

  it('把整个数据根当可写根同样拒绝：它把 bin、plugins、会话日志一起圈进去了', () => {
    expect(() => createWriteTool({ runtimeWrite: { agentHome: home, roots: [home] } })).toThrow(
      ToolConfigError,
    );
  });

  it('相对路径不许当可写根：它相对谁取决于进程 cwd，而边界不该依赖那个', () => {
    expect(() =>
      createWriteTool({ runtimeWrite: { agentHome: home, roots: ['desktop/scratch-a'] } }),
    ).toThrow(ToolConfigError);
  });

  it('文件系统根不许当可写根——那等于把整盘开放', () => {
    expect(() =>
      createWriteTool({ runtimeWrite: { agentHome: home, roots: [path.parse(home).root] } }),
    ).toThrow(ToolConfigError);
  });

  /*
   * **数据根之外的目录同样不许当可写根。**
   *
   * 前四条守的都是"往 `.topos` 内部放宽"这一个方向：不许相对路径、不许整盘、
   * 不许是也不许圈住运行时必需的落点。但 `runtimeCriticalReason` 的判定**只在
   * 数据根之内生效**（那是刻意的——用户项目里也有 `bin/`，一并判成必需是误伤），
   * 于是一个压根不在数据根里的根**每一条检查都过**：`~/.ssh` 是绝对路径、不是
   * 文件系统根、也圈不住 `<home>/bin`。
   *
   * 这条路是 `Write` / `Edit` 的 `scope: 'runtime'`，它**不经工作区边界**
   * （`fs-write.ts` 里 runtime 与 workspace 是互斥的两条分支），也不看沙箱模式。
   * 少这一条检查，`scope: 'runtime'` 就是一条可以指向盘上任何地方的写入通道，
   * 而整个模块的说法是"模型能碰 `.topos` 的哪一部分"。
   */
  it('数据根之外的目录不许当可写根——这条路是开给 `.topos` 的，不是开给整个磁盘的', () => {
    const outside = path.join(fixture.base, 'elsewhere', '.ssh');

    expect(() => createWriteTool({ runtimeWrite: { agentHome: home, roots: [outside] } })).toThrow(
      ToolConfigError,
    );
  });
});

/**
 * **第二层保护单独立得住。**
 *
 * 这一组不经 `createWriteTool`，直接调 `guardRuntimeWritePath` 并**手工构造**一份
 * 绕过了 `assertRuntimeWriteAccess` 的 access。理由是变异检验逼出来的：把
 * `guardRuntimeWritePath` 里那句逐路径复查删掉，上面所有用例都还是绿的——因为
 * 经装配进来的可写根永远不含运行时必需的落点，那条分支根本走不到。
 *
 * 而它不是死代码：`guardRuntimeWritePath` 是**转出去的**（`@topos/tools` 的公开面），
 * 下一个消费者完全可能自己拼一份 access 就调它。这一层就是那时候唯一还在的保护，
 * 所以断言得摆在它自己该立住的地方，而不是靠上面那几条间接盖住。
 */
describe('可写根被人放宽的那一天，逐路径复查仍然拦得住', () => {
  it('把整个数据根当可写根硬塞进来，捆绑的 Node 依然写不得', () => {
    const wide = { agentHome: home, roots: [home] };

    const outcome = guardRuntimeWritePath(wide, path.join(home, 'bin', 'node'), RESOLVER);

    expect(outcome.kind).toBe('rejected');
  });

  it('同一份 access 下，会话日志与明文密钥同样写不得', () => {
    const wide = { agentHome: home, roots: [home] };

    const log = guardRuntimeWritePath(wide, path.join(sessionsRoot, 's1', 'x.jsonl'), RESOLVER);
    const config = guardRuntimeWritePath(wide, path.join(home, 'config.json'), RESOLVER);

    expect([log.kind, config.kind]).toEqual(['rejected', 'rejected']);
  });

  it('而同一份 access 下开放目录仍然放行——复查拦的是必需的那几个，不是一刀切', () => {
    const wide = { agentHome: home, roots: [home] };

    const outcome = guardRuntimeWritePath(wide, path.join(scratch, 'dusk.json'), RESOLVER);

    expect(outcome.kind).toBe('ok');
  });
});

describe('缺省一字不变', () => {
  it('不给 runtimeWrite 时那条路一律拒绝，不悄悄退回工作区边界', async () => {
    const inside = fixture.file('inside.txt', '原样\n');

    const result = await createWriteTool().execute(
      { path: inside, scope: 'runtime', contents: '改过了\n' },
      fixture.ctx,
    );

    expect(result.ok).toBe(false);
    expect(fs.readFileSync(inside, 'utf8')).toBe('原样\n');
  });

  it('不给 scope 时仍只认工作区，开放目录写不进去', async () => {
    const result = await createWriteTool({ runtimeWrite: access }).execute(
      { path: path.join(scratch, 'x.json'), contents: '{}\n' },
      fixture.ctx,
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe('path-outside-workspace');
  });

  it('scope 写错了当场是入参错误，而不是悄悄按缺省跑', async () => {
    const result = await createWriteTool({ runtimeWrite: access }).execute(
      { path: 'dusk/item.json', scope: 'runtme', contents: '{}\n' },
      fixture.ctx,
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid-input');
  });
});
