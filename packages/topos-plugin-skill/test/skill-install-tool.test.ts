/**
 * `skill_install`：**给模型的**技能安装工具。
 *
 * 这是本仓库里最危险的一个工具，理由写在这儿而不只是代码注释里：
 * 装一份技能等于**把第三方写的指令喂给模型，而它下一步就会照着干**。
 * 它与其余工具的区别不是"能改文件"，是"能改自己"。
 *
 * 因此四条纪律，每一条都有用例钉着：
 *
 *  1. **每一次安装都要人当场点头。** 不是配置里预先授权，是这一次、这个源、
 *     这个名字。用户说不，就一个字节都不写。
 *  2. **没有应答通道就不装这个工具。** 与 `ask_user` 同规矩——没人可问时装上它，
 *     等于给模型一条"问了必然没人答"的路，而它会一直等下去。
 *  3. **拒绝走返回值通道，不抛异常**（`tools/types.ts` 的铁律）：抛出去会被循环
 *     裹成一句泛化的"工具失败"，模型看不出是被人拒了，只会换个参数再试一次。
 *  4. **那一次点头不覆盖沙箱模式**：只读运行下即便用户点头也不装，而且**根本不问**。
 *     理由见下面那个 describe 的注释与 `src/node/skill-install-tool.ts` 的文件头。
 *
 * 本文件从 `@topos/cli` 搬过来：实现搬了，用例跟着走。搬家的理由见
 * `src/node/skill-install.ts` 的文件头——桌面宿主引不到命令行那一份。
 */
import { mkdtempSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { SandboxMode } from '@core/exec/sandbox';
import type { InputRequest } from '@core/security/types';
import { guardWriteMode } from '@topos/core/tool-guard';
import type { ToolContext, ToolResult } from '@core/tools/types';
import {
  SKILL_INSTALL_CHOICES,
  SKILL_INSTALL_TOOL_NAME,
  createSkillInstallTool,
} from '@/install-tool';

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

/**
 * 上下文里**只有沙箱策略是被读的**（模式闸），其余字段这个工具一概不碰：
 * 它写的是 `<home>/skills`，既不走工作区边界也不走读写登记册。
 */
function contextWith(mode: SandboxMode): ToolContext {
  return { policy: { mode, workspaceRoot: path.join(tmpdir(), 'unused-ws') } } as ToolContext;
}

/** 缺省档。绝大多数会话在用它——本文件其余用例说的都是「能装的时候怎么装」。 */
const WRITABLE = contextWith('workspace-write');

function run(
  tool: ReturnType<typeof createSkillInstallTool>,
  input: unknown,
  context: ToolContext = WRITABLE,
): Promise<ToolResult> {
  return tool.execute(input, context);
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

    expect(tool.uiPresentation).toEqual({ title: '安装技能', tone: 'rose', icon: 'download' });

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

  /**
   * **桌面上不加操作的一个回车，不得等于安装。**
   *
   * 桌面那张选择卡（`topos-app` 的 `ComposerChoiceCard`）挂载时无条件 `setActive(0)`、
   * 卡片一出现即抢焦点、空草稿回车直接提交高亮项——**`choices[0]` 就是"随手一个回车"
   * 的落点**（那一侧由 `composer-answer.test.tsx` 的回车用例钉着）。同意排第一的话，
   * 一次肌肉记忆的回车就把一份第三方写的指令装成了此后所有会话的行为指引。
   *
   * 这条与 `@topos/plugin-subagent` 的同名用例是同一个 bug 的两处落点；技能这一处
   * 更不可逆——子代理这一轮就收尾了，技能正文会一直留在盘上。
   *
   * 断言落在**顺序**上，不落在标签上：措辞改了不该红，顺序换回去必须红。
   */
  it('第一个选项是不装那个——桌面上的默认项落在它身上', async () => {
    const root = home();
    const user = scriptedUser('answered', SKILL_INSTALL_CHOICES.no);
    const tool = createSkillInstallTool({ ask: user.ask, skillsDir: skillsDirOf(root) });

    await run(tool, { source: sourceDir(root, 'greeter') });

    expect(user.asked[0]?.choices?.[0]?.id).toBe(SKILL_INSTALL_CHOICES.no);
  });

  /**
   * **命令行上两道确认闸的按法必须一致。**
   *
   * 终端的选择题渲染（`topos-cli` 的 `render/prompt.tsx`）按 `allowCustom` 分岔：
   * 不带它时选项标成 `[1]`、按下 `1` 即选中；带它时选项标成 `[:1]`，而 `1` 会掉进
   * 自由文本分支。两道闸一边一种按法，用户就得记住"这一次该怎么按"。
   *
   * 这条钉的是本工具这一侧的前提：**它不要自由文本**。子代理那道闸也已经不要了
   * （`@topos/plugin-subagent` 的 `confirmRequest`），于是终端上两道题都是「按序号选择」。
   */
  it('这道题不收自由文本：终端上按序号就能选中', async () => {
    const root = home();
    const user = scriptedUser('answered', SKILL_INSTALL_CHOICES.no);
    const tool = createSkillInstallTool({ ask: user.ask, skillsDir: skillsDirOf(root) });

    await run(tool, { source: sourceDir(root, 'greeter') });

    expect(user.asked[0]?.allowCustom).toBe(undefined);
    expect(user.asked[0]?.choices).toHaveLength(2);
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

/**
 * **审批不覆盖模式**——本仓此前没裁过的一条，裁在这里。
 *
 * 两者答的不是同一个问题，因此是**合取**不是析取：模式闸答「这次运行允不允许写」，
 * 那是用户开跑前一次性设定的上界；那一次点头答「这件具体的事你同意吗」，那是上界
 * 之内的逐次准入。上界为零时没有可批准的余量，「批准」就无从谈起。
 *
 * 反过来让点头抬高上界，代价是三条：
 *
 *  1. **弹窗的说服力由模型控制。** 源与名字都是它给的字符串，而只读恰恰是「我不
 *     信任这一轮」时选的那一档。把最后一道闸交给一个可能已经被劫持的写手，
 *     只读就只剩一个名字。
 *  2. **界面上没有那句话。** composer 里的「只读」旁边没有写「除了装技能」，
 *     要让点头覆盖模式，就得先把那句话写上去——而那是一句谁都不想写的话。
 *  3. **不对称。** 判「不覆盖」的代价只是用户得自己把档位调到 workspace-write，
 *     而拒绝理由已经指着那个开关；判「覆盖」的代价是这一档说的话和它做的事对不上，
 *     且没有任何地方会报错。
 *
 * 与 `guardWriteMode` 注释里那条同源：模式闸放行不等于边界放行，反过来也一样。
 */
describe('只读运行下，用户点头也装不了', () => {
  it('read-only 里当场拒绝，且一句都不问用户——问了也没有可批准的余量', async () => {
    const root = home();
    const user = scriptedUser('answered', SKILL_INSTALL_CHOICES.yes);
    const tool = createSkillInstallTool({ ask: user.ask, skillsDir: skillsDirOf(root) });

    const result = await run(
      tool,
      { source: sourceDir(root, 'greeter') },
      contextWith('read-only'),
    );

    expect(result.code).toBe('read-only-mode');
    expect(user.asked).toEqual([]);
    expect(readdirSync(skillsDirOf(root))).toEqual([]);
  });

  /*
   * **判定必须是 core 那一份，不是这里另写的一句。** 断言逐字节相等而不是
   * `toContain('只读')`：本仓反复吃亏于「同一件事两份实现然后漂移」，而漂移的表现
   * 恰恰是措辞先分岔、判据后分岔。这条钉的是「用的是同一个函数」。
   */
  it('拒绝理由与写入类工具逐字节相同：闸只有一道，不是这里再写一句', async () => {
    const root = home();
    const context = contextWith('read-only');
    const tool = createSkillInstallTool({
      ask: scriptedUser('answered', SKILL_INSTALL_CHOICES.yes).ask,
      skillsDir: skillsDirOf(root),
    });

    const result = await run(tool, { source: sourceDir(root, 'greeter') }, context);

    expect(result.output).toBe(guardWriteMode(context.policy, SKILL_INSTALL_TOOL_NAME)?.output);
  });

  it('danger-full-access 与缺省档一样装得进：闸拦的是只读，不是「非缺省」', async () => {
    const root = home();
    const tool = createSkillInstallTool({
      ask: scriptedUser('answered', SKILL_INSTALL_CHOICES.yes).ask,
      skillsDir: skillsDirOf(root),
    });

    const result = await run(
      tool,
      { source: sourceDir(root, 'greeter') },
      contextWith('danger-full-access'),
    );

    expect(result.ok).toBe(true);
    expect(existsSync(path.join(root, 'skills', 'greeter', 'SKILL.md'))).toBe(true);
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

/**
 * **同名已存在时，回执给的出路必须是模型真有的。** 本工具没有覆盖参数
 * （`force: false` 写死），从前那句「要换成这一份得显式覆盖」指向一条不存在的路
 * （审查记录 §5.2）。判据取结构：失败结局，且正文点到 `as` 这个它真能改的入参。
 */
describe('同名技能已存在', () => {
  it('失败，并指向 as 这个真实入参，而不是不存在的覆盖开关', async () => {
    const root = home();
    const skillsDir = skillsDirOf(root);
    mkdirSync(path.join(skillsDir, 'dup'), { recursive: true });
    const user = scriptedUser('answered', SKILL_INSTALL_CHOICES.yes);
    const tool = createSkillInstallTool({ ask: user.ask, skillsDir });

    const result = await run(tool, { source: sourceDir(root, 'dup') });

    expect(result.ok).toBe(false);
    expect(result.output).toContain('as');
    expect(result.output).not.toContain('--force');
    expect(existsSync(path.join(skillsDir, 'dup', 'SKILL.md'))).toBe(false);
  });
});
