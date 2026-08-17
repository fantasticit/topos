/**
 * `skill_install`：**给模型的**技能安装工具。
 *
 * ## 为什么它不在缺省工具表里，而要宿主显式装
 *
 * 这是本仓库里最危险的一个工具：装一份技能等于**把第三方写的指令喂给模型，
 * 而它下一步就会照着干**。它与其余写入类工具的区别不是「能改文件」，是「能改自己」。
 * 因此它走 `extraTools` 那条口子——装不装是部署方的决定，不是库替它做的。
 *
 * ## 为什么每一次都要人点头
 *
 * 授权不做成配置里的预先许可，而是**这一次、这个源、这个名字**的当场确认。
 * 而且——**没有应答通道就不该注册这个工具**（与 `ask_user` 同规矩）：
 * 没人可问时装上它，等于给模型一条「问了必然没人答」的路。
 *
 * ## 为什么模型不能改用 Bash 自己装
 *
 * 沙箱的环境表是空的（不隐式继承宿主进程，那条泄漏路径不会有任何测试变红），
 * 因此 `$HOME` 为空、`PATH` 里没有 git / npx；而 `<ws>/skills/` 又在可写边界之外。
 * 实测的形态是模型一路撞 `npx: command not found`、`/.nvm/...`、npm 缓存无权限，
 * 最后把技能装进了 `~/.claude/skills` 而不是工作区——`Skill` 永远加载不到它。
 * 本工具在**宿主进程**里跑 git，是唯一走得通的路。
 *
 * ## 一处如实的局限
 *
 * 出网限制的后端今天不存在（`plugin/index.ts` 顶部记着同一件事），因此这个工具
 * 能访问哪些地址取决于这台机器的网络本身，运行时管不住。用户那一次点头是**唯一**
 * 的闸门，所以它必须问得足够具体。
 */
import type { InputRequest, InputResponder } from '../security/types.js';
import { toolFailure, type Tool, type ToolResult } from '../tools/types.js';

import { installSkills } from './skill-install.js';

/**
 * 安装实现从本模块一并转出。
 *
 * 本文件是 `@topos/core/skills` 这个子路径入口的落点，而命令行要的是
 * `installSkills`（`topos skill add` 与本工具**必须共用**那一份，各写一遍迟早
 * 出现「命令行拒绝覆盖而工具静默覆盖」）。入口只开一个，两个消费者都够得着。
 */
export { installSkills, type InstallSpec } from './skill-install.js';

export const SKILL_INSTALL_TOOL_NAME = 'skill_install';

/**
 * 同意与拒绝各占一个选项。**没有默认项**——回车不该等于同意。
 *
 * 转出是刻意的：宿主界面与用例都得按同一个 id 认人，抄一份字面量过去，
 * 改名那天工具会在「用户明明点了同意」的情况下拒绝安装。
 */
export const SKILL_INSTALL_CHOICES = { yes: 'install', no: 'reject' } as const;

export interface SkillInstallToolOptions {
  /** 宿主的提问应答通道。**没有它就别注册本工具。** */
  readonly ask: InputResponder;
  /** 落点：`<ws>/skills`。 */
  readonly skillsDir: string;
  readonly signal?: AbortSignal | undefined;
}

function stringField(input: unknown, name: string): string | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const value = (input as Record<string, unknown>)[name];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/**
 * 问得**足够具体**：一句「要装个技能吗」让用户没法判断该不该点头。
 *
 * 但也**不许说得比自己知道的更确定**：源要在用户点头之后才 clone，而一个
 * 没有 `skills/` 子目录的仓库会被逐个顶层目录地装下去。原来那句写的是
 * "安装一份技能"——一次点头可能装进 N 份，而用户以为自己批的是一份。
 */
function confirmRequest(source: string, as: string | undefined): InputRequest {
  const naming =
    as === undefined
      ? '（这个源里有几份技能要取回来才知道；它们会一起装上）'
      : `，装成名字「${as}」`;
  return {
    type: 'input',
    prompt:
      `agent 想从 ${source} 安装技能${naming}。\n` +
      '技能正文会原样成为它此后的行为指引——**装进来的指令它会照着干**。' +
      '只在你认得这个来源、并且愿意让它影响后续所有会话时才同意。',
    choices: [
      { id: SKILL_INSTALL_CHOICES.yes, label: '装' },
      { id: SKILL_INSTALL_CHOICES.no, label: '不装' },
    ],
  };
}

export function createSkillInstallTool(options: SkillInstallToolOptions): Tool {
  return {
    name: SKILL_INSTALL_TOOL_NAME,
    description:
      '从一个本地目录或 git 地址安装一份技能到当前工作区。' +
      '**每一次都要用户当场同意**，他拒绝时本次调用即失败——那是正常结局，不要换个说法重试。' +
      '装完之后可以用 Skill 按名加载它。',
    inputSchema: {
      type: 'object',
      properties: {
        source: {
          type: 'string',
          description: '本地目录路径，或 git 地址（https / ssh / git@）。',
        },
        as: { type: 'string', description: '装成什么名字。缺省用源里的名字。' },
      },
      required: ['source'],
    },
    async execute(input: unknown): Promise<ToolResult> {
      const source = stringField(input, 'source');
      if (source === undefined) {
        // 参数都还没对就去打扰用户，是在训练他闭着眼点同意。
        return toolFailure('invalid-input', 'source 必须是非空字符串：给一个目录路径或 git 地址。');
      }
      const as = stringField(input, 'as');

      const answer = await options.ask(confirmRequest(source, as), { signal: options.signal });
      // **默认不是同意**：应答通道回了 `answered` 却没给选项（界面异常、协议串台）时
      // 按「没同意」办——一个歧义的点头比明确的拒绝危险得多。
      if (answer.outcome !== 'answered' || answer.choiceId !== SKILL_INSTALL_CHOICES.yes) {
        /*
         * **码是 `command-failed`，因而计入失败预算。**
         *
         * 这正是「不要换个说法重试」那句话的执行层落点：不计预算的话，模型可以
         * 对着同一个源反复弹窗，而用户每拒绝一次都换来下一次打扰。
         */
        return toolFailure(
          'command-failed',
          '用户没有同意安装这份技能。这是一个正常结局：换个说法再问一次不会改变它。',
        );
      }

      try {
        const installed = await installSkills({
          source,
          ...(as === undefined ? {} : { as }),
          // **不给模型覆盖既有技能的权力**：换版本是一次人该拍板的决定，
          // 而覆盖掉的那一份没有第二处留存。
          force: false,
          skillsDir: options.skillsDir,
        });
        return { ok: true, output: `已装：${installed.join('、')}。用 Skill 按名加载它。` };
      } catch (error) {
        // 拒绝走返回值通道：抛出去会被循环裹成一句泛化的「工具失败」，
        // 模型看不出到底是源不对还是同名已存在。
        return toolFailure(
          'command-failed',
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  };
}
