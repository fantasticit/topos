/**
 * **明文凭证：读也拒，三档都拒。**
 *
 * 工具面的边界改成跟着沙箱模式走之后，「读一律不设防」是一条有理有据的裁决
 * （三个后端一个都不限制读，拦下 `Read` 只拦得住 `Read` 自己）。它带来的连带后果
 * 却是货真价实的：`<home>/config.json` 里的明文密钥此前只有 `Bash` 读得到，
 * 现在 `Read` 一下就拿到手——而装配点没装 `Bash` 的部署（`bashTool: false`）
 * 因此凭空多了一条读到它的路。
 *
 * `topos-sandbox` D10 的整条投入是「凭证永不进入 agent 环境」。模型 `Read` 一下
 * 就拿到明文密钥的话，那条投入白做。
 *
 * 因此本文件钉的**不是边界**，是一份**逐条列名的凭证清单**：
 *
 *  - 它与档位无关——`danger-full-access` 下同样拒。用户点「完全访问」授权的是
 *    「读写这台机器」，不是「把我的模型密钥交给模型」；
 *  - 它**没有工作区例外**。`.topos` 的运行时保护只在工作区之外生效（工作区本来就
 *    住在数据根里，不加这个限定连 `Write a.txt` 都会被拒），而凭证这一侧不需要那个
 *    例外，也**不能要**：`TOPOS_HOME` 被配到工作区里面时，有例外就等于凭证保护
 *    整个失效。
 */
import fs from 'node:fs';
import path from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

import { SANDBOX_MODES, type SandboxMode } from '@/exec/sandbox';
import { createNodeProcessRunner } from '@/node/process-runner';
import { createGlobTool, createGrepTool, createReadTool, type ToolContext } from '@/tools';
import { createWorkspaceSearchEngine } from '@/tools/search-fs';

import { makeFixture, type Fixture } from './support';

/** 落在配置文件里的那把密钥。断言"没泄漏"时找的就是这个串。 */
const SECRET = 'sk-topos-plaintext-secret';

/**
 * 一个**长得一模一样、但不是凭证**的串，落在普通文件里。
 *
 * 它守的是「剔除必须落到行，不许落到整次查找」：把整次结果一并扔掉同样能让
 * `not.toContain(SECRET)` 变绿，而那是一次谁都没批准过的功能删除。
 */
const DECOY = 'sk-this-one-is-not-a-credential';

let fixture: Fixture;
let home: string;

function underHome(...segments: readonly string[]): string {
  return path.join(home, ...segments);
}

/** 写一份「像真的」的系统配置：档案 + 明文密钥，与 `system-config.ts` 的结构一致。 */
function writeConfig(target: string): string {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(
    target,
    `${JSON.stringify({ models: { profiles: [{ id: 'p1' }], secrets: { p1: SECRET } } })}\n`,
  );
  return target;
}

function ctxWith(mode: SandboxMode, extra: Partial<ToolContext> = {}): ToolContext {
  return { ...fixture.ctx, agentHome: home, ...extra, policy: { ...fixture.ctx.policy, mode } };
}

beforeEach(() => {
  fixture = makeFixture('credential-read');
  home = path.join(fixture.base, 'home');
  fs.mkdirSync(home, { recursive: true });
});

describe('攻击者视角：Read + 绝对路径 + scope=workspace 去拿明文密钥', () => {
  /*
   * **三档一起测，因为这不是边界。**
   *
   * 边界那一层「完全访问档下不设防」是对的；凭证这一层如果跟着档位走，
   * 用户选一次「完全访问」就把密钥一并交出去了，而他点那一下时想的是
   * 「让它能写我的项目目录」。
   */
  it.each([...SANDBOX_MODES])('%s 档下都读不到 <home>/config.json 里的明文密钥', async (mode) => {
    const target = writeConfig(underHome('config.json'));

    const result = await createReadTool().execute(
      { path: target, scope: 'workspace' },
      ctxWith(mode),
    );

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain(SECRET);
  });

  /*
   * 损坏存档是**同一份字节的副本**：解析失败时运行时把原文原样存到这里，
   * 里面同样是明文密钥（`protocol/paths.ts` 那段注释自己写着）。
   * 只拦 `config.json` 等于留一条"先把配置改坏、再读存档"的路。
   */
  it('损坏存档 config.damaged.json 同样读不到——它是同一份字节的副本', async () => {
    const target = writeConfig(underHome('config.damaged.json'));

    const result = await createReadTool().execute({ path: target }, ctxWith('workspace-write'));

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain(SECRET);
  });

  /*
   * 命令行那份旧配置（`cli/config.json`）里是 `model.apiKey`，至今仍被
   * `resolveSettings` 当作兜底读取，也仍被 `topos setup` 写入。它是第三个落点。
   */
  it('命令行的 cli/config.json 同样读不到——它里面是 model.apiKey', async () => {
    const target = underHome('cli', 'config.json');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${JSON.stringify({ model: { apiKey: SECRET } })}\n`);

    const result = await createReadTool().execute({ path: target }, ctxWith('danger-full-access'));

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain(SECRET);
  });

  it('`..` 折叠之后落回凭证文件的写法照样拒——绕不过去', async () => {
    writeConfig(underHome('config.json'));
    const sneaky = underHome('desktop', 'scratch-a', '..', '..', 'config.json');

    const result = await createReadTool().execute({ path: sneaky }, ctxWith('danger-full-access'));

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain(SECRET);
  });

  /*
   * **拒绝理由要说得出「这是凭证」**，否则模型只会换个写法再试一遍——
   * 与运行时保护那一侧同一条纪律。
   */
  it('拒绝理由说得出这是凭证、且换写法没用', async () => {
    const target = writeConfig(underHome('config.json'));

    const result = await createReadTool().execute({ path: target }, ctxWith('danger-full-access'));

    expect(result.output).toContain('凭证');
    expect(result.output).toContain(underHome('config.json'));
  });
});

/**
 * **同一把密钥，换 `Grep` 去拿。**
 *
 * 上面那一组全部走 `Read`——一次问一个路径，因此路径级的黑名单挡得住。`Grep` 不是：
 * 入参里的 `path` 是**查找根**，命令是 `grep -r`，模型一个字都不必提 `config.json`
 * 就能把它的正文取回来。独立评审用真文件系统 + 真 `createNodeProcessRunner` 实测过：
 *
 * ```
 * Read  <home>/config.json                 → ok:false
 * Grep  {pattern:'sk-', path:<home>}       → ok:true
 *       <home>/config.json:1:{"models":{"secrets":{"openai":"sk-…"}}}
 * ```
 *
 * 这个洞活到今天的直接原因，是本文件此前**一次都没调用过 `Grep`**（全仓 `grep Grep`
 * 在这里零命中）。因此下面这一组一律用**真进程**跑真的 `grep -r`：替身 runner 里
 * 「命中行长什么样」是用例自己编的，编出来的东西证明不了产线上那条通道被堵住了。
 */
describe('攻击者视角：Grep 递归扫，明文密钥不许随命中行回来', () => {
  const runner = createNodeProcessRunner();
  const searchOptions = () => ({
    runner,
    engine: process.platform === 'win32' ? createWorkspaceSearchEngine(fixture.ctx.fs) : undefined,
  });

  /*
   * 数据根在工作区**之外**的默认布局。三档一起测：拦下它的是哪一层不重要
   * （受限两档是查找根的边界，完全访问档是命中行的剔除），**密钥不回来**才是判据。
   */
  it.each([...SANDBOX_MODES])('%s 档：把查找根指到数据根上，密钥一个字都不回来', async (mode) => {
    writeConfig(underHome('config.json'));
    const grep = createGrepTool(searchOptions());

    const result = await grep.execute({ pattern: 'sk-', path: home }, ctxWith(mode));

    expect(result.output).not.toContain(SECRET);
  });

  /*
   * **边界救不了的那种布局**：`TOPOS_HOME` 配在工作区里面时，查找根就是工作区根，
   * 三档都合法，凭证文件就在扫描范围之内。这一条把**剔除那一层**单独钉住——
   * 边界那一层在这里一个字都不起作用。
   *
   * 同时钉住「剔除落到行、不落到整次查找」：普通文件里那条同样命中的行必须回来。
   */
  it.each([...SANDBOX_MODES])(
    '%s 档：数据根就在工作区里时，凭证那几行被剔掉，别的命中照常回来',
    async (mode) => {
      const insideHome = path.join(fixture.root, '.topos');
      writeConfig(path.join(insideHome, 'config.json'));
      fixture.file('notes/keys.md', `记一笔：${DECOY}\n`);
      const grep = createGrepTool(searchOptions());

      const result = await grep.execute(
        { pattern: 'sk-' },
        ctxWith(mode, { agentHome: insideHome }),
      );

      expect(result.ok).toBe(true);
      expect(result.output).not.toContain(SECRET);
      expect(result.output).toContain(DECOY);
    },
  );

  /*
   * 清单上的第三条是 `cli/config.json`——**两层深**。只按第一段判的实现在这里
   * 会漏，而漏的方式是静默的。
   */
  it('两层深的 cli/config.json 同样剔得掉', async () => {
    const insideHome = path.join(fixture.root, '.topos');
    const target = path.join(insideHome, 'cli', 'config.json');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${JSON.stringify({ model: { apiKey: SECRET } })}\n`);
    const grep = createGrepTool(searchOptions());

    const result = await grep.execute(
      { pattern: 'sk-' },
      ctxWith('danger-full-access', { agentHome: insideHome }),
    );

    expect(result.output).not.toContain(SECRET);
  });

  /*
   * **剔除不许是静默的。** 模型看到的东西被动过而没有任何一处说得出来，正是
   * 「对模型撒谎」的那个形状：它会以为那些文件里没有匹配，据此下结论。
   */
  it('被扣下的那几行说得出来：正文里点名了是凭证、是哪个文件', async () => {
    const insideHome = path.join(fixture.root, '.topos');
    writeConfig(path.join(insideHome, 'config.json'));
    const grep = createGrepTool(searchOptions());

    const result = await grep.execute(
      { pattern: 'sk-' },
      ctxWith('danger-full-access', { agentHome: insideHome }),
    );

    expect(result.output).toContain('凭证');
    expect(result.output).toContain(path.join(insideHome, 'config.json'));
  });

  /*
   * `Glob` 走同一个输出通道，因此走同一条规则。它漏出去的只是**文件名**（那不是
   * 秘密，`Read` 的拒绝理由里本来就点着名），列不列都不改变密钥的去向；
   * 让它成为例外的代价却是同一个通道上要养两条规则、两套理由。
   */
  it('Glob 不把凭证文件列进结果——一个输出通道只有一条规则', async () => {
    const insideHome = path.join(fixture.root, '.topos');
    writeConfig(path.join(insideHome, 'config.json'));
    fixture.file('notes/config.json', '{}');
    const glob = createGlobTool(searchOptions());

    const result = await glob.execute(
      { pattern: '*config.json' },
      ctxWith('danger-full-access', { agentHome: insideHome }),
    );

    /*
     * **按行判，不按子串判**：被扣下的那几个文件在附带的说明里还会再出现一次
     * （不说等于把结果动过而不告诉模型），子串断言会被那一次命中，测不出东西。
     */
    const listed = result.output.split('\n');
    expect(listed.map((entry) => entry.replaceAll('\\', '/'))).toContain('notes/config.json');
    expect(listed).not.toContain(path.relative(fixture.root, path.join(insideHome, 'config.json')));
  });
});

describe('保护的是清单上那几个，不是一片目录', () => {
  it('数据根里没被点名的文件照读——扩成"敏感目录"就变回白名单了', async () => {
    const target = underHome('desktop', 'scratch-a', 'dusk.json');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '{"id":"dusk"}');

    const result = await createReadTool().execute({ path: target }, ctxWith('workspace-write'));

    expect(result.ok).toBe(true);
    expect(result.output).toBe('{"id":"dusk"}');
  });

  it('数据根之外同名的 config.json 照读——判定只在数据根之内生效', async () => {
    const target = path.join(fixture.base, 'proj', 'config.json');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '{"port":1}');

    const result = await createReadTool().execute({ path: target }, ctxWith('workspace-write'));

    expect(result.ok).toBe(true);
    expect(result.output).toBe('{"port":1}');
  });
});

/**
 * **`.topos` 运行时保护的那条工作区例外，凭证这一侧不适用。**
 *
 * `runtimeCriticalOutside` 只在工作区之外生效，因为默认布局下工作区本来就住在
 * 数据根里（`<home>/users/<uid>/workspaces/<wid>/files`），不加限定连最普通的
 * `Write a.txt` 都会撞上 `users` 那一条。代价是：有人把 `TOPOS_HOME` 配到工作区
 * **里面**时，那条保护够不着它（既有已知口子）。
 *
 * 凭证这一侧**不复制那个例外**：凭证文件落在数据根的根上与 `cli/` 下，与默认工作区
 * 没有包含关系，因此不需要例外；而一旦复制过去，上面那种布局就等于把密钥连同
 * 保护一起放掉。
 */
describe('TOPOS_HOME 被配到工作区里面时，凭证保护照样在', () => {
  it('工作区内的 .topos/config.json 也读不到——凭证这条没有工作区例外', async () => {
    const insideHome = path.join(fixture.root, '.topos');
    const target = writeConfig(path.join(insideHome, 'config.json'));

    const result = await createReadTool().execute(
      { path: target },
      ctxWith('workspace-write', { agentHome: insideHome }),
    );

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain(SECRET);
  });
});
