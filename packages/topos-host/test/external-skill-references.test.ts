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
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { prepareConversationInput } from '@/external-conversation-input.js';
import { ToposHost } from '@/host.js';

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

/** 一个装了一份技能的工作区。技能落在工作区那一层（三层来源里最靠前的那层）。 */
async function fixture(skill?: { name: string; body: string }) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-skills-'));
  const host = new ToposHost({ home, homedir: home });
  cleanup = async () => {
    // 收尾三步与 `external-file-references.test.ts` 同序：外部运行时先关，再弃宿主、删目录。
    await externalRuntimeFor(host).close();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  };
  await host.createWorkspace('workspace', '工作空间');
  host.selectWorkspace('workspace');
  await host.createSession('parent', 'workspace');
  const workspace = await host.workspaceOf('workspace');
  if (skill !== undefined) {
    const dir = path.join(workspace.scope.paths.skills, skill.name);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'SKILL.md'), skill.body);
  }
  return { host, workspace };
}

async function deliver(host: ToposHost, text: string): Promise<string> {
  const prepared = await prepareConversationInput(
    host,
    'parent',
    { id: 'input', text: `@agent{codex} ${text}`, at: 1, sandboxMode: 'read-only' },
    { agent: 'codex', text },
  );
  return prepared.address.text;
}

it('技能引用换成正文的绝对路径，内部文法一个字都不留', async () => {
  const { host } = await fixture({ name: 'lark-slides-pro', body: '# 做 PPT\n\n第一步……' });

  const delivered = await deliver(host, '@skill{lark-slides-pro} 做个上海城市历史和旅游的 ppt');

  // 内部文法不许吐给外部程序——它会照着猜，然后给出一个像模像样的错误结论。
  expect(delivered).not.toContain('@skill{');
  // 交出去的是一条**能直接打开**的绝对路径，且指到 SKILL.md 本身而不是目录。
  const matched = /"path":("(?:[^"\\]|\\.)*")/u.exec(delivered);
  expect(matched).not.toBeNull();
  const file = JSON.parse(matched![1]!) as string;
  expect(path.isAbsolute(file)).toBe(true);
  expect(path.basename(file)).toBe('SKILL.md');
  // 用户那句话原样还在：换掉的只有那个记号。
  expect(delivered).toContain('做个上海城市历史和旅游的 ppt');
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

/** 对照组：没挂技能的那句话**一个字都不动**。 */
it('没有技能引用时正文原样交出去', async () => {
  const { host } = await fixture();

  expect(await deliver(host, '做个上海城市历史和旅游的 ppt')).toBe('做个上海城市历史和旅游的 ppt');
});

/** 挂了两份就换两处；顺序与位置都不许错。 */
it('两份技能各换各的', async () => {
  const { host } = await fixture({ name: 'first', body: '# 一' });
  const workspace = await host.workspaceOf('workspace');
  const second = path.join(workspace.scope.paths.skills, 'second');
  await mkdir(second, { recursive: true });
  await writeFile(path.join(second, 'SKILL.md'), '# 二');

  const delivered = await deliver(host, '先 @skill{first} 再 @skill{second} 收尾');

  expect(delivered).not.toContain('@skill{');
  expect(delivered.indexOf('first')).toBeLessThan(delivered.indexOf('second'));
  expect(delivered.startsWith('先 ')).toBe(true);
  expect(delivered.endsWith(' 收尾')).toBe(true);
});
