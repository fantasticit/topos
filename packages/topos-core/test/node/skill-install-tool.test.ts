/**
 * `skill_install`：**给模型的**技能安装工具。
 *
 * 这是本仓库里最危险的一个工具，理由写在这儿而不只是代码注释里：
 * 装一份技能等于**把第三方写的指令喂给模型，而它下一步就会照着干**。
 * 它与其余工具的区别不是"能改文件"，是"能改自己"。
 *
 * 因此三条纪律，每一条都有用例钉着：
 *
 *  1. **每一次安装都要人当场点头。** 不是配置里预先授权，是这一次、这个源、
 *     这个名字。用户说不，就一个字节都不写。
 *  2. **没有应答通道就不装这个工具。** 与 `ask_user` 同规矩——没人可问时装上它，
 *     等于给模型一条"问了必然没人答"的路，而它会一直等下去。
 *  3. **拒绝走返回值通道，不抛异常**（`tools/types.ts` 的铁律）：抛出去会被循环
 *     裹成一句泛化的"工具失败"，模型看不出是被人拒了，只会换个参数再试一次。
 *
 * 本文件从 `@topos/cli` 搬过来：实现搬了，用例跟着走。搬家的理由见
 * `src/node/skill-install.ts` 的文件头——桌面宿主引不到命令行那一份。
 */
import { mkdtempSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { InputRequest } from '@/security/types';
import type { ToolContext, ToolResult } from '@/tools/types';
import {
  SKILL_INSTALL_CHOICES,
  SKILL_INSTALL_TOOL_NAME,
  createSkillInstallTool,
} from '@/node/skill-install-tool';

const roots: string[] = [];

function home(): string {
  const made = mkdtempSync(path.join(tmpdir(), 'topos-skill-tool-'));
  roots.push(made);
  return made;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

/** 工具压根不看上下文；给一个空壳，好让用例说的是"它问没问人"而不是装配。 */
const NO_CONTEXT = {} as ToolContext;

function run(tool: ReturnType<typeof createSkillInstallTool>, input: unknown): Promise<ToolResult> {
  return tool.execute(input, NO_CONTEXT);
}

/** 一个按剧本回答的用户。**记下被问了什么**——"有没有真的问"是本文件的核心。 */
function scriptedUser(outcome: 'answered' | 'cancelled' | 'unavailable', choiceId?: string) {
  const asked: InputRequest[] = [];
  return {
    asked,
    ask: async (request: InputRequest) => {
      asked.push(request);
      return choiceId === undefined ? { outcome } : { outcome, choiceId };
    },
  };
}

function sourceDir(root: string, name: string): string {
  const dir = path.join(root, 'src', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\n---\n\n照着做。\n`, 'utf8');
  return dir;
}

function skillsDirOf(root: string): string {
  const dir = path.join(root, 'skills');
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe('每一次安装都要人当场点头', () => {
  it('答应了才装，且问的时候说得出源与名字', async () => {
    const root = home();
    const user = scriptedUser('answered', SKILL_INSTALL_CHOICES.yes);
    const tool = createSkillInstallTool({ ask: user.ask, skillsDir: skillsDirOf(root) });
    const source = sourceDir(root, 'greeter');

    const result = await run(tool, { source });

    expect(result.ok).toBe(true);
    expect(user.asked).toHaveLength(1);
    // 问题里必须带上源：一句"要装个技能吗"让用户没法判断该不该点头。
    expect(user.asked[0]?.prompt).toContain(source);
    expect(existsSync(path.join(root, 'skills', 'greeter', 'SKILL.md'))).toBe(true);
  });

  it('说不装就**一个字节都不写**', async () => {
    const root = home();
    const user = scriptedUser('answered', SKILL_INSTALL_CHOICES.no);
    const tool = createSkillInstallTool({ ask: user.ask, skillsDir: skillsDirOf(root) });

    const result = await run(tool, { source: sourceDir(root, 'rejected') });

    expect(result.ok).toBe(false);
    expect(existsSync(path.join(root, 'skills', 'rejected'))).toBe(false);
  });

  it('取消与没人应答同样不装', async () => {
    const root = home();
    const skillsDir = skillsDirOf(root);
    const cancelled = createSkillInstallTool({ ask: scriptedUser('cancelled').ask, skillsDir });
    const unavailable = createSkillInstallTool({ ask: scriptedUser('unavailable').ask, skillsDir });

    const first = await run(cancelled, { source: sourceDir(root, 'a') });
    const second = await run(unavailable, { source: sourceDir(root, 'b') });

    expect(first.ok).toBe(false);
    expect(second.ok).toBe(false);
    expect(readdirSync(skillsDir)).toEqual([]);
  });

  it('没答完就不装：**默认不是同意**', async () => {
    // 应答通道回了 `answered` 却没给选项（界面异常、协议串台）时，
    // 按"没同意"办——一个歧义的点头比明确的拒绝危险得多。
    const root = home();
    const user = scriptedUser('answered');
    const tool = createSkillInstallTool({ ask: user.ask, skillsDir: skillsDirOf(root) });

    const result = await run(tool, { source: sourceDir(root, 'ambiguous') });

    expect(result.ok).toBe(false);
    /*
     * **判据要落在盘上。** 只断言返回值时，一个"既写下技能又回 ok:false"的实现
     * 照样通过——而这条恰恰是最危险的那一档（歧义的点头）。旁边两条都查了盘。
     */
    expect(readdirSync(skillsDirOf(root))).toEqual([]);
  });
});

describe('失败走返回值通道', () => {
  it('源里没有技能时是一次工具失败，不是抛出去的异常', async () => {
    const root = home();
    const empty = path.join(root, 'empty');
    mkdirSync(empty, { recursive: true });
    const tool = createSkillInstallTool({
      ask: scriptedUser('answered', SKILL_INSTALL_CHOICES.yes).ask,
      skillsDir: skillsDirOf(root),
    });

    const result = await run(tool, { source: empty });

    expect(result.ok).toBe(false);
  });

  it('入参缺 source 时当场拒绝，且**没有去问用户**', async () => {
    const root = home();
    const user = scriptedUser('answered', SKILL_INSTALL_CHOICES.yes);
    const tool = createSkillInstallTool({ ask: user.ask, skillsDir: skillsDirOf(root) });

    const result = await run(tool, {});

    expect(result.ok).toBe(false);
    // 参数都还没对就去打扰用户，是在训练他闭着眼点同意。
    expect(user.asked).toEqual([]);
  });
});

/**
 * **失败必须带上循环认得的码，且正文进得了模型的上下文。**
 *
 * 此前这个工具住在命令行里，返回的是 `{ ok, error: { code, message } }`，靠一次
 * `as unknown as Tool` 混进工具表。两处后果都无声：
 *
 *  - `ToolResult` 根本没有 `error` 字段，于是**模型收到的正文是空的**——
 *    用户明明点了"不装"，模型只看到一次没有任何说明的失败；
 *  - `rejected` / `install-failed` 不在 `TOOL_FAILURE_CLASSIFICATION` 里，
 *    `classifyToolFailure` 返回 `undefined`，于是这次失败**既不计失败预算也不终止**——
 *    模型可以对着同一个源反复弹窗，用户每拒绝一次换来下一次打扰。
 */
describe('失败的形状', () => {
  it('拒绝与安装失败都带 command-failed，且把原因写进正文', async () => {
    const root = home();
    const rejected = createSkillInstallTool({
      ask: scriptedUser('answered', SKILL_INSTALL_CHOICES.no).ask,
      skillsDir: skillsDirOf(root),
    });

    const result = await run(rejected, { source: sourceDir(root, 'nope') });

    // `ran-and-failed` 那一档：结果回给模型，但计入失败预算——
    // 这正是"换个说法再问一次不会改变它"那句话的执行层落点。
    expect(result.code).toBe('command-failed');
    expect(readdirSync(skillsDirOf(root))).toEqual([]);

    /*
     * **"被人拒了"要和"装失败了"说得不一样。**
     *
     * 两条此前的断言一模一样（都只有 `output.length > 0`），于是一个对所有失败
     * 都回同一句"工具失败"的实现全通过——而那正是文件头说的那个 bug：模型看不出
     * 是被人拒了，只会换个说法再试一遍。判据落在**两者可区分**上，不落在具体
     * 措辞上（文案会改，而断言文案本仓库是禁的）。
     */
    const empty = path.join(root, 'empty-source');
    mkdirSync(empty, { recursive: true });
    const failing = createSkillInstallTool({
      ask: scriptedUser('answered', SKILL_INSTALL_CHOICES.yes).ask,
      skillsDir: skillsDirOf(root),
    });
    const failed = await run(failing, { source: empty });

    expect(failed.code).toBe('command-failed');
    expect(failed.output).not.toBe(result.output);
  });

  it('入参不合法归 invalid-call 那一档，不烧失败预算', async () => {
    const root = home();
    const tool = createSkillInstallTool({
      ask: scriptedUser('answered', SKILL_INSTALL_CHOICES.yes).ask,
      skillsDir: skillsDirOf(root),
    });

    const result = await run(tool, {});

    // 模型读了这句话就能自己改对，正是我们希望它多试几次的地方。
    expect(result.code).toBe('invalid-input');
    expect(result.output.length).toBeGreaterThan(0);
  });
});

describe('工具的身份', () => {
  it('名字是稳定的——提示词与审批表都按它认人', () => {
    const root = home();
    const tool = createSkillInstallTool({
      ask: scriptedUser('answered', SKILL_INSTALL_CHOICES.yes).ask,
      skillsDir: skillsDirOf(root),
    });

    expect(tool.name).toBe(SKILL_INSTALL_TOOL_NAME);
  });
});
