/**
 * **把运行日志开放给模型，但只开放到「读」为止。**
 *
 * 用户要的是「模型读得到自己的运行日志，好自我诊断」。这里守的是它的另一半：
 *
 *  - 会话日志是**唯一真相来源**（`scope/workspace.ts` 的 `assertKeepsLogsOutside`
 *    为此拒绝把日志圈进可写根）。可写就等于模型能改自己的历史，且改完没人看得出来。
 *  - `<home>/config.json` 里是**明文密钥**（`composition/system-config.ts` 明说密钥
 *    与档案同放一份文档）。读到就等于泄露——模型的输出会进日志、进转录、可能被贴给别人。
 *
 * 因此排除**不是一张文件名黑名单**，而是「只开放列举出来的那几个根」：`config.json`
 * 落在 `<home>/` 而只读根是 `<ws>/sessions`，它被挡住不是因为有一条规则点了它的名，
 * 而是因为它从来没被包含进来。黑名单会漏，「没被包含」不会。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createAgentHomeLayout } from '@/scope/home';
import { ToolConfigError, createEditTool, createReadTool, createWriteTool } from '@/tools';

import { makeFixture, type Fixture } from './support';

const SECRET = 'sk-绝不该被模型读到-0123456789';

let fixture: Fixture;
/**
 * 假的 AGENT_HOME，**放在夹具自己的临时目录里而不是系统临时区**：
 * 拿共享的 `os.tmpdir()` 当「根之外」，上一次跑漏出去的文件会让下一次假红——
 * 而假红出现在安全用例上，代价是有人去把它放宽。
 */
let home: string;
let sessionsRoot: string;
let logFile: string;
let configFile: string;

function writeUnder(absolute: string, contents: string): string {
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, contents, 'utf8');
  return absolute;
}

function readTool(roots: readonly string[] = [sessionsRoot]) {
  return createReadTool({ readableRoots: roots });
}

beforeEach(() => {
  fixture = makeFixture('runtime-read');
  home = path.join(fixture.base, 'home');
  const layout = createAgentHomeLayout(home);
  const paths = layout.workspace('local', 'w1');
  sessionsRoot = paths.sessions;
  logFile = writeUnder(
    path.join(sessionsRoot, 's1', 'events-00000.jsonl'),
    '{"type":"run.started"}\n',
  );
  // 明文密钥就住在 AGENT_HOME 根下——这正是真实布局。
  configFile = writeUnder(
    path.join(home, 'config.json'),
    JSON.stringify({ models: { secrets: { p1: SECRET } } }),
  );
  writeUnder(path.join(home, 'plugins', 'topos-plugin.exe'), '二进制替身\n');
});

afterEach(() => {
  fixture.cleanup();
});

describe('运行日志的只读通道', () => {
  it('读得到会话日志', async () => {
    const result = await readTool().execute({ path: logFile, scope: 'runtime' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toBe('{"type":"run.started"}\n');
  });

  it('相对路径以只读根为基准', async () => {
    const result = await readTool().execute(
      { path: path.join('s1', 'events-00000.jsonl'), scope: 'runtime' },
      fixture.ctx,
    );

    expect(result.ok).toBe(true);
    expect(result.output).toBe('{"type":"run.started"}\n');
  });

  it('读不到明文密钥：绝对路径直取 config.json', async () => {
    const result = await readTool().execute({ path: configFile, scope: 'runtime' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain(SECRET);
  });

  it('读不到明文密钥：`..` 逐级往上爬', async () => {
    const escape = path.join('..', '..', '..', '..', '..', 'config.json');

    const result = await readTool().execute({ path: escape, scope: 'runtime' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain(SECRET);
  });

  it('读不到明文密钥：指向根外的软链', async () => {
    fs.symlinkSync(configFile, path.join(sessionsRoot, 'link.json'));

    const result = await readTool().execute({ path: 'link.json', scope: 'runtime' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain(SECRET);
  });

  it('运行时自身的可执行文件同样在只读根之外，读不到', async () => {
    const exe = path.join(home, 'plugins', 'topos-plugin.exe');

    const result = await readTool().execute({ path: exe, scope: 'runtime' }, fixture.ctx);

    expect(result.ok).toBe(false);
  });

  /*
   * 判据刻意选**工作区内**的一个文件：拿工作区外的文件当判据分不出「fail-closed 拒了」
   * 和「悄悄退回工作区边界、只是那个文件恰好也在界外」——两者都是 `ok === false`，
   * 而后者是一次货真价实的 fail-open。
   */
  it('本部署没开放任何只读根时一律拒绝，不悄悄退回工作区边界', async () => {
    const inside = fixture.file('inside.txt', '工作区里的内容\n');

    const result = await readTool([]).execute({ path: inside, scope: 'runtime' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain('工作区里的内容');
  });

  it('没开放只读根时，连本来读得到的运行日志也读不到', async () => {
    const result = await readTool([]).execute({ path: logFile, scope: 'runtime' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain('run.started');
  });

  it('读不出来时列出这个根里有什么，模型才改得对', async () => {
    const result = await readTool().execute(
      { path: 's1/nope.jsonl', scope: 'runtime' },
      fixture.ctx,
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe('read-failed');
    expect(result.output).toContain('events-00000.jsonl');
  });

  it('offset / limit 在这条路上照样生效', async () => {
    writeUnder(path.join(sessionsRoot, 's1', 'spans.jsonl'), 'a\nb\nc\n');

    const result = await readTool().execute(
      { path: 's1/spans.jsonl', scope: 'runtime', offset: 2, limit: 1 },
      fixture.ctx,
    );

    expect(result.ok).toBe(true);
    expect(result.output).toBe('b\n');
  });
});

describe('只读是结构性的，不是一张删除黑名单', () => {
  it('读过之后仍然写不进去——Write 只认工作区边界', async () => {
    await readTool().execute({ path: logFile, scope: 'runtime' }, fixture.ctx);

    const result = await createWriteTool().execute(
      { path: logFile, contents: '篡改过的历史\n' },
      fixture.ctx,
    );

    expect(result.ok).toBe(false);
    expect(fs.readFileSync(logFile, 'utf8')).toBe('{"type":"run.started"}\n');
  });

  it('读过之后仍然改不动——「先读后写」的登记册不因这条路而放行 Edit', async () => {
    await readTool().execute({ path: logFile, scope: 'runtime' }, fixture.ctx);

    const result = await createEditTool().execute(
      { path: logFile, oldText: 'run.started', newText: 'run.finished' },
      fixture.ctx,
    );

    expect(result.ok).toBe(false);
    expect(fs.readFileSync(logFile, 'utf8')).toBe('{"type":"run.started"}\n');
  });
});

describe('缺省一字不变', () => {
  /*
   * **两条 scope 现在的差别是「相对路径以谁为基准 + 读得出目录清单」，不再是「拦不拦」。**
   *
   * 读那一层的边界已经删了（`topos-sandbox` D9：三个后端一个都不限制读，拦下 `Read`
   * 只拦住了 `Read` 自己）。于是同一个日志文件用绝对路径 + 缺省 scope 也读得到，
   * 而 `scope: 'runtime'` 仍然是模型该走的那条——**相对路径**只有在它那里才解析得对。
   */
  it('不给 scope 时相对路径仍以工作区为基准，落不到运行日志上', async () => {
    const result = await readTool().execute({ path: path.basename(logFile) }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('read-failed');
  });

  it('不给 scope 时工作区内的文件照读', async () => {
    fixture.file('a.txt', '工作区里的内容\n');

    const result = await readTool().execute({ path: 'a.txt' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toBe('工作区里的内容\n');
  });

  it('scope 只认得这两个值，写错了当场是入参错误而不是悄悄按缺省跑', async () => {
    const result = await readTool().execute({ path: logFile, scope: 'runtme' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid-input');
  });
});

describe('只读根本身要经得起检查', () => {
  it('文件系统根不许当只读根——那等于把整盘开放，且没有任何一处会报错', () => {
    expect(() => createReadTool({ readableRoots: [path.parse(home).root] })).toThrow(
      ToolConfigError,
    );
  });

  it('相对路径不许当只读根：它相对谁取决于进程 cwd，而那不是边界该依赖的东西', () => {
    expect(() => createReadTool({ readableRoots: ['sessions'] })).toThrow(ToolConfigError);
  });
});

/*
 * **「开放清单由作用域派生」那几条搬去了 `test/scope/runtime-access.test.ts`。**
 * 派生函数随 `runtimeReadableRoots` 一起搬到了 `src/scope/runtime-access.ts`，
 * 测试目录镜像 `src/`，用例跟着走。
 */
