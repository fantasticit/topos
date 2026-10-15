/**
 * **`@skill{...}` 得换成外部 Agent 看得懂的东西。**
 *
 * 用户实测：挂一份技能再 `@` 一位外部 Agent，屏幕上是「装载技能 失败」。日志里那条
 * 消息的原文是
 *
 * ```text
 * @agent{claude|Claude Code}  @skill{lark-slides-pro} 做个上海城市历史和旅游的 ppt
 * ```
 *
 * `parseAgentAddress` 只剥掉 `@agent{...}`，**剩下的原样交了出去**——外部 Agent 收到
 * 一串它不认识的内部文法，按自己的规矩去 `<cwd>/.claude/skills/` 里找，那里当然没有：
 * 本仓的技能装在 `~/.topos/skills/` 等三层目录里。
 *
 * 判据落在**交出去的那段文本**上（`prepared.address.text`）：那是外部 Agent 真正收到的
 * 东西，不是"我们记了什么"。
 */
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, expect, it } from 'vitest';
import { bindExternalSession, externalAgentPlugin } from '@topos/plugin-external-agent';
import { skillPlugin, USER_SKILLS_DIRNAME } from '@topos/plugin-skill';
import workPlugin from '@test-plugin/work';

import { openSessionContext } from '@topos/core';
import { prepareExternalInputReferences } from '@topos/plugin-external-agent/node';
import { materializePluginExternalInput } from '@topos/plugin-runtime';
import { contributionsOf } from '@host-test/plugin-contribution-fixture.js';
import { ToposHost } from '../fixtures/external-test-host.js';

let cleanup: (() => Promise<void>) | undefined;
/** 这次 fixture 的家目录。两份技能要种在同一层，否则测不出"两处各换各的"。 */
let currentHome = '';

function homeOf(_host: ToposHost): string {
  return currentHome;
}

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

/**
 * 一个装了一份技能的工作区。
 *
 * **`layer` 那一格不是摆设**：技能是三层叠加的（工作区 `<ws>/skills` > 用户级
 * `~/.topos/skills` > 预制资产），而**用户报障的那一份在用户级**
 * （实测 `~/.topos/skills/lark-slides-pro`，工作区那层只有另外两份）。
 *
 * 独立评审实跑过：fixture 只种工作区那层时，把实现换成只读工作区层，四条用例一条都不红
 * ——**对用户报障的那一层零机检**。所以默认种在用户级。
 */
async function fixture(skill?: { name: string; body: string; layer?: 'workspace' | 'user' }) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-skills-'));
  currentHome = home;
  const host = new ToposHost({
    home,
    homedir: home,
    pluginContributions: await contributionsOf([
      { id: '@topos/plugin-work', module: workPlugin },
      { id: '@topos/plugin-skill', module: skillPlugin },
      { id: '@topos/plugin-external-agent', module: externalAgentPlugin },
    ]),
  });
  cleanup = async () => {
    // 收尾三步与 `external-session-input/external-file-references.test.ts` 同序：插件数据作用域先关，再弃宿主、删目录。
    await host.closePluginDataScopes();
    await host.dispose();
    await rm(home, { recursive: true, force: true });
  };
  await host.createWorkspace('workspace', '工作空间');
  host.selectWorkspace('workspace');
  await host.createSession('parent', 'workspace');
  const workspace = await host.workspaceOf('workspace');
  if (skill !== undefined) {
    const root =
      skill.layer === 'workspace'
        ? path.join(workspace.scope.dir, USER_SKILLS_DIRNAME)
        : path.join(home, USER_SKILLS_DIRNAME);
    const dir = path.join(root, skill.name);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'SKILL.md'), skill.body);
  }
  return { host, workspace };
}

/** 交给外部 Agent 的那段正文：与宿主认领路径同一份插件输入转换，再形成文件副本。 */
async function deliver(host: ToposHost, text: string): Promise<string> {
  const owner = openSessionContext(await host.workspaceOf('workspace'), { sessionId: 'parent' });
  const prepared = await prepareExternalInputReferences(owner, text, {
    userId: host.userId,
    files: undefined,
    transformInput: (value) =>
      materializePluginExternalInput(host.pluginContributions, owner, value),
  });
  return prepared.deliveredText;
}

it('用户级那一层的技能也解得出路径，按它读出来就是那份正文', async () => {
  const body = '# 做 PPT\n\n第一步……';
  const { host } = await fixture({ name: 'lark-slides-pro', body });

  const delivered = await deliver(host, '@skill{lark-slides-pro} 做个上海城市历史和旅游的 ppt');

  // 内部文法不许吐给外部程序——它会照着猜，然后给出一个像模像样的错误结论。
  expect(delivered).not.toContain('@skill{');
  const matched = /"path":("(?:[^"\\]|\\.)*")/u.exec(delivered);
  expect(matched).not.toBeNull();
  const file = JSON.parse(matched![1]!) as string;
  expect(path.isAbsolute(file)).toBe(true);
  /*
   * **判据是"按这条路径读出来就是那份正文"**，不是"看起来像个路径"。
   * 只断 `isAbsolute` 与 `basename === 'SKILL.md'` 的话，往路径里插一层不存在的目录
   * 照样绿（独立评审实跑过）。
   */
  expect(await readFile(file, 'utf8')).toBe(body);
  // 用户那句话原样还在：换掉的只有那个记号。
  expect(delivered).toContain('做个上海城市历史和旅游的 ppt');
});

/** 工作区那一层盖在用户级上面，取的必须是盖过之后的那一份。 */
it('工作区那一层的技能同样解得出来', async () => {
  const body = '# 工作区自己的那份';
  const { host } = await fixture({ name: 'lark-slides-pro', body, layer: 'workspace' });

  const delivered = await deliver(host, '@skill{lark-slides-pro} 做点什么');
  const file = JSON.parse(/"path":("(?:[^"\\]|\\.)*")/u.exec(delivered)![1]!) as string;

  expect(await readFile(file, 'utf8')).toBe(body);
});

/**
 * **专家那一半：这一轮不交正文，但记号也不许漏出去。**
 *
 * 「不注入专家定义」只否掉了正文，没有否掉泄露——`@expert{local-claude-code|Claude Code}`
 * 原样交出去，毛病与技能那次一模一样（独立评审点名）。
 */
it('专家引用收成人话，不把内部标识交出去', async () => {
  const { host } = await fixture();

  const delivered = await deliver(host, '请 @expert{local-claude-code|Claude Code} 帮忙看一下');

  expect(delivered).not.toContain('@expert{');
  expect(delivered).not.toContain('local-claude-code');
  expect(delivered).toContain('@Claude Code');
});

/**
 * **技能不存在就当场说**，不交给外部 Agent 去猜——让它拿着一个不存在的名字跑一趟，
 * 换回来的是一份更难查的失败（用户看到的就是截图里那句「装载技能 失败」）。
 */
it('挂了一份没装的技能时当场报错，且报得出名字', async () => {
  const { host } = await fixture();

  await expect(deliver(host, '@skill{not-installed} 随便做点什么')).rejects.toThrow(
    /not-installed/u,
  );
});

it('绑定会话里的引用准备失败会拒绝提交，不提前记用户轮次', async () => {
  const { host, workspace } = await fixture();
  await bindExternalSession(host.process.docs, {
    engine: 'external',
    userId: host.userId,
    agent: 'codex',
    project: workspace.scope.root,
    sessionId: 'parent',
    workspaceId: 'workspace',
  });

  await expect(
    host.submit('parent', '@skill{not-installed} 随便做点什么', 'read-only'),
  ).rejects.toThrow(/not-installed/u);
  expect(JSON.stringify(host.sessions.framesAfter('parent', 0))).not.toContain('not-installed');
});

/** 对照组：没挂技能的那句话**一个字都不动**。 */
it('没有技能引用时正文原样交出去', async () => {
  const { host } = await fixture();

  expect(await deliver(host, '做个上海城市历史和旅游的 ppt')).toBe('做个上海城市历史和旅游的 ppt');
});

/** 挂了两份就换两处；顺序与位置都不许错。 */
it('两份技能各换各的', async () => {
  const { host } = await fixture({ name: 'first', body: '# 一' });
  const workspace = await host.workspaceOf('workspace');
  void workspace;
  const second = path.join(homeOf(host), 'skills', 'second');
  await mkdir(second, { recursive: true });
  await writeFile(path.join(second, 'SKILL.md'), '# 二');

  const delivered = await deliver(host, '先 @skill{first} 再 @skill{second} 收尾');

  expect(delivered).not.toContain('@skill{');
  expect(delivered.indexOf('first')).toBeLessThan(delivered.indexOf('second'));
  expect(delivered.startsWith('先 ')).toBe(true);
  expect(delivered.endsWith(' 收尾')).toBe(true);
});
