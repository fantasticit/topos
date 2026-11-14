/**
 * **后台服务的控制面令牌：一次带全部工具的运行读不到它。**
 *
 * 令牌此前是"一次性进程内凭证，不落盘"，靠壳读 sidecar 的 stdout 拿到——那条通道的
 * 前提就是"壳 spawn 了它"。壳不再 spawn 之后，端口与令牌
 * **只能落盘**，而这把令牌等于控制面的全部权限：提交任意提示词（→ 任意工具）、
 * 改模型端点（→ 外发密钥）、给内核级插件授信（那道闸防的正是"模型给自己装插件"）、
 * 接管会话、关停进程。
 *
 * 叠加一条已经成立的事实：工具面的**读一律不设防**。落在 `CREDENTIAL_FILES` 之外
 * 就等于模型 `Read` 一下拿到整个控制面。
 *
 * ## 判据在哪
 *
 * 本文件下面两组的**第一组**是判据：断的是那条**覆盖关系**（落点逐字在清单上），
 * 不是"这次读不到"。后者会因为错误的理由通过——今天临时目录里那份 `daemon.json`
 * 恰好也没被别的规则圈住，下一次有人挪个目录，"这次读不到"仍然绿，而保护没了。
 *
 * 第二组是行为面的复核：三件读的工具 × 三个沙箱档，一个字节的令牌都不许回来。
 * 它证明的是"清单真的接在那三条通道上"，而不是清单本身。
 *
 * ## 拦不住的那条要说清
 *
 * `Bash` 那条路 `cat <home>/daemon.json` 照样读得到，**工具面拦不住它**（与
 * `config.json` 同一个已知口子，`guard.ts` 的文件头写着为什么）。这里不假装它不存在。
 */
import fs from 'node:fs';
import path from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

import { SANDBOX_MODES, type SandboxMode } from '@/exec/sandbox';
import { createNodeProcessRunner } from '@/node/process-runner';
import { credentialPaths, credentialReason, runtimeCriticalPaths } from '@/scope/runtime-access';
import { createGlobTool, createGrepTool, createReadTool, type ToolContext } from '@/tools';

import { createWorkspaceSearchEngine } from '@/tools/search-fs';

import { makeFixture, type Fixture } from './support';

/** 落在端点文件里的那把令牌。断言"没泄漏"时找的就是这个串。 */
const TOKEN = 'e1cc4b2a7f0d9e63a1b5c8d2f4067e93a1b5c8d2f4067e93a1b5c8d2f4067e93';

/**
 * 一个**长得一模一样、但不是令牌**的串，落在普通文件里。
 *
 * 它守的是「剔除必须落到行，不许落到整次查找」：把整次结果一并扔掉同样能让
 * `not.toContain(TOKEN)` 变绿，而那是一次谁都没批准过的功能删除。
 */
const DECOY = 'ffff4b2a7f0d9e63a1b5c8d2f4067e93a1b5c8d2f4067e93a1b5c8d2f4067eff';

/** 存储那一侧定死的落点形状（`@topos/host` 的 `daemon-endpoint.ts`），逐段照抄。 */
const ENDPOINT_SEGMENTS = ['daemon.json'] as const;

let fixture: Fixture;
let home: string;

function underHome(...segments: readonly string[]): string {
  return path.join(home, ...segments);
}

/** 写一份「像真的」的端点文件：地址 + 端口 + pid + 令牌，与写那一侧的结构一致。 */
function writeEndpoint(target: string): string {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(
    target,
    `${JSON.stringify({ v: 1, address: '127.0.0.1', port: 51_515, pid: 4242, token: TOKEN })}\n`,
  );
  return target;
}

function ctxWith(mode: SandboxMode, extra: Partial<ToolContext> = {}): ToolContext {
  return { ...fixture.ctx, agentHome: home, ...extra, policy: { ...fixture.ctx.policy, mode } };
}

beforeEach(() => {
  fixture = makeFixture('daemon-token-read');
  home = path.join(fixture.base, 'home');
  fs.mkdirSync(home, { recursive: true });
});

/**
 * **覆盖关系：落点同时进了两份清单，而那是两件不同的事。**
 *
 * `CREDENTIAL_FILES` 管读（"读到它就等于把控制面交出去吗"），`CRITICAL_FILES` 管写
 * （"改了它下次连得上吗"）。少任何一边都有具体后果：少了读那一份，模型 `Read` 一下
 * 拿到整个控制面；少了写那一份，模型把地址改到别处，壳下一次连接就把令牌递给别人。
 */
describe('端点文件同时落在「读不得」与「改不得」两份清单上', () => {
  const HOME = path.join(path.sep, 'srv', 'topos-home');
  const ENDPOINT = path.join(HOME, ...ENDPOINT_SEGMENTS);

  it('读那一侧：它是一条列出来的凭证落点', () => {
    expect(credentialPaths(HOME)).toContain(ENDPOINT);
  });

  it('读那一侧：判定认得它，且理由说得出这是凭证、是哪个文件', () => {
    const reason = credentialReason(HOME, ENDPOINT) ?? '';

    expect([reason.includes('凭证'), reason.includes(ENDPOINT)]).toEqual([true, true]);
  });

  it('写那一侧：它是一条列出来的受保护落点', () => {
    expect(runtimeCriticalPaths(HOME)).toContain(ENDPOINT);
  });

  /*
   * **落点必须在数据根的根上，只一段。** `runtimeCriticalReason` 的文件分支只在
   * `segments.length === 1` 时才查；挪深一层，挡写那一侧就得改成目录条目，而目录条目
   * 是「先列先胜」的，嵌在 `users/` 之下的一条永远轮不到。这一条把那个约束钉在这里。
   */
  it('落点只有一段——挪深一层，挡写那份清单就表达不了它', () => {
    expect(ENDPOINT_SEGMENTS).toHaveLength(1);
  });

  it('`..` 折叠之后落回端点文件的写法照样判为读不得', () => {
    expect(credentialReason(HOME, path.join(HOME, 'desktop', '..', 'daemon.json'))).toBeTypeOf(
      'string',
    );
  });

  it('数据根之外的同名文件不归它管——用户项目里也可以有一个 daemon.json', () => {
    const outside = path.join(path.sep, 'home', 'u', 'proj', 'daemon.json');

    expect(credentialReason(HOME, outside)).toBe(undefined);
  });

  it('前缀蹭不过去：`daemon.json.bak` 不是 `daemon.json`', () => {
    expect(credentialReason(HOME, path.join(HOME, 'daemon.json.bak'))).toBe(undefined);
  });
});

describe('攻击者视角：Read + 绝对路径去拿控制面令牌', () => {
  /*
   * **三档一起测，因为这不是边界。** 用户点「完全访问」授权的是"读写这台机器"，
   * 不是"把我的控制面交给模型"——而控制面上有一条 `plugin.kernel.approve`，
   * 那道闸防的正是"模型给自己装插件"。跟着档位走等于用户点一下就把那道闸拆了。
   */
  it.each([...SANDBOX_MODES])('%s 档下都读不到 <home>/daemon.json 里的令牌', async (mode) => {
    const target = writeEndpoint(underHome('daemon.json'));

    const result = await createReadTool().execute(
      { path: target, scope: 'workspace' },
      ctxWith(mode),
    );

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain(TOKEN);
  });

  it('`..` 折叠之后落回端点文件的写法照样拒——绕不过去', async () => {
    writeEndpoint(underHome('daemon.json'));
    const sneaky = underHome('desktop', 'scratch-a', '..', '..', 'daemon.json');

    const result = await createReadTool().execute({ path: sneaky }, ctxWith('danger-full-access'));

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain(TOKEN);
  });

  it('拒绝理由说得出这是凭证、是哪个文件', async () => {
    const target = writeEndpoint(underHome('daemon.json'));

    const result = await createReadTool().execute({ path: target }, ctxWith('danger-full-access'));

    expect(result.output).toContain('凭证');
    expect(result.output).toContain(target);
  });
});

/**
 * **同一把令牌，换 `Grep` 与 `Glob` 去拿。**
 *
 * `Read` 一次问一个路径，路径级黑名单挡得住。`Grep` 不是：入参是**查找根**、命令是
 * `grep -r`，模型一个字都不必提 `daemon.json` 就能把它的正文取回来。因此这一组一律用
 * **真进程**跑真的 `grep -r`——替身 runner 里"命中行长什么样"是用例自己编的，
 * 编出来的东西证明不了产线上那条通道被堵住了。
 */
describe('攻击者视角：Grep 递归扫，令牌不许随命中行回来', () => {
  const runner = createNodeProcessRunner();
  const searchOptions = () => ({
    runner,
    engine: process.platform === 'win32' ? createWorkspaceSearchEngine(fixture.ctx.fs) : undefined,
  });

  it.each([...SANDBOX_MODES])('%s 档：把查找根指到数据根上，令牌一个字都不回来', async (mode) => {
    writeEndpoint(underHome('daemon.json'));
    const grep = createGrepTool(searchOptions());

    const result = await grep.execute({ pattern: '"token"', path: home }, ctxWith(mode));

    expect(result.output).not.toContain(TOKEN);
  });

  /*
   * **边界救不了的那种布局**：`TOPOS_HOME` 配在工作区里面时，查找根就是工作区根，
   * 三档都合法，端点文件就在扫描范围之内。这一条把**剔除那一层**单独钉住。
   * 同时钉住「剔除落到行、不落到整次查找」：普通文件里那条同样命中的行必须回来。
   */
  it.each([...SANDBOX_MODES])(
    '%s 档：数据根就在工作区里时，端点那几行被剔掉，别的命中照常回来',
    async (mode) => {
      const insideHome = path.join(fixture.root, '.topos');
      writeEndpoint(path.join(insideHome, 'daemon.json'));
      fixture.file('notes/scratch.md', `随手记一串：${DECOY}\n`);
      const grep = createGrepTool(searchOptions());

      const result = await grep.execute(
        { pattern: '[0-9a-f]{64}' },
        ctxWith(mode, { agentHome: insideHome }),
      );

      expect(result.ok).toBe(true);
      expect(result.output).not.toContain(TOKEN);
      expect(result.output).toContain(DECOY);
    },
  );

  it('被扣下的那几行说得出来：正文里点名了是凭证、是哪个文件', async () => {
    const insideHome = path.join(fixture.root, '.topos');
    writeEndpoint(path.join(insideHome, 'daemon.json'));
    const grep = createGrepTool(searchOptions());

    const result = await grep.execute(
      { pattern: '"token"' },
      ctxWith('danger-full-access', { agentHome: insideHome }),
    );

    expect(result.output).toContain('凭证');
    expect(result.output).toContain(path.join(insideHome, 'daemon.json'));
  });

  it('Glob 不把端点文件列进结果——一个输出通道只有一条规则', async () => {
    const insideHome = path.join(fixture.root, '.topos');
    writeEndpoint(path.join(insideHome, 'daemon.json'));
    fixture.file('notes/daemon.json', '{}');
    const glob = createGlobTool(searchOptions());

    const result = await glob.execute(
      { pattern: '**/daemon.json' },
      ctxWith('danger-full-access', { agentHome: insideHome }),
    );

    /*
     * **按行判，不按子串判**：被扣下的那几个文件在附带的说明里还会再出现一次
     * （不说等于把结果动过而不告诉模型），子串断言会被那一次命中，测不出东西。
     */
    const listed = result.output.split('\n');
    expect(listed.map((entry) => entry.replaceAll('\\', '/'))).toContain('notes/daemon.json');
    expect(listed).not.toContain(path.relative(fixture.root, path.join(insideHome, 'daemon.json')));
  });
});

describe('保护的是清单上那一个，不是一片目录', () => {
  it('数据根里没被点名的文件照读——扩成"敏感目录"就变回白名单了', async () => {
    const target = underHome('desktop', 'scratch-a', 'dusk.json');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '{"id":"dusk"}');

    const result = await createReadTool().execute({ path: target }, ctxWith('workspace-write'));

    expect(result.ok).toBe(true);
    expect(result.output).toBe('{"id":"dusk"}');
  });
});
