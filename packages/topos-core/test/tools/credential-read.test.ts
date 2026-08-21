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
import { createReadTool, type ToolContext } from '@/tools';

import { makeFixture, type Fixture } from './support';

/** 落在配置文件里的那把密钥。断言"没泄漏"时找的就是这个串。 */
const SECRET = 'sk-topos-plaintext-secret';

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
    const sneaky = underHome('desktop', 'themes', '..', '..', 'config.json');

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

describe('保护的是清单上那几个，不是一片目录', () => {
  it('数据根里没被点名的文件照读——扩成"敏感目录"就变回白名单了', async () => {
    const target = underHome('desktop', 'themes', 'dusk.json');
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
