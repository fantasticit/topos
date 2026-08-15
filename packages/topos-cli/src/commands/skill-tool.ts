/**
 * `skill_install`：**给模型的**技能安装工具。
 *
 * ## 为什么它在宿主这一层，而不在 `@topos/core` 里
 *
 * 装一份技能要么读本地目录、要么 `git clone`——那是**子进程与网络**。
 * `@topos/core` 不认识 git，也不该认识；而命令行本来就有这套逻辑
 * （`installSkills`，与 `topos skill add` 共用同一份）。`extraTools` 正是
 * 转出面上为这种"宿主自己的工具"留的口子。
 *
 * ## 为什么每一次都要人点头
 *
 * 这是本仓库里最危险的一个工具：装一份技能等于**把第三方写的指令喂给模型，
 * 而它下一步就会照着干**。它与其余写入类工具的区别不是"能改文件"，是"能改自己"。
 *
 * 因此授权不做成配置里的预先许可，而是**这一次、这个源、这个名字**的当场确认。
 * 而且——**没有应答通道就不注册这个工具**（与 `ask_user` 同规矩）：
 * 没人可问时装上它，等于给模型一条"问了必然没人答"的路。
 *
 * ## 一处如实的局限
 *
 * 出网限制的后端今天不存在（`@topos/core` 的 `plugin/index.ts` 顶部记着同一件事），
 * 因此这个工具能访问哪些地址，取决于这台机器的网络本身，运行时管不住。
 * 用户那一次点头是**唯一**的闸门，所以它必须问得足够具体。
 */
import type { InputRequest, InputResponder } from '@topos/core';

import { installSkills } from './skill.js';

export const SKILL_INSTALL_TOOL_NAME = 'skill_install';

/**
 * 同意与拒绝各占一个选项。**没有默认项**——回车不该等于同意。
 *
 * 转出是刻意的：宿主界面与用例都得按同一个 id 认人，抄一份字面量过去，
 * 改名那天工具会在"用户明明点了同意"的情况下拒绝安装。
 */
export const SKILL_INSTALL_CHOICES = { yes: 'install', no: 'reject' } as const;

export interface SkillInstallToolOptions {
  /** 宿主的提问应答通道。**没有它就别注册本工具。** */
  readonly ask: InputResponder;
  /** 落点：`<ws>/skills`。 */
  readonly skillsDir: string;
  readonly signal?: AbortSignal | undefined;
}

/** 与 `@topos/core` 的 `Tool` 结构一致；这里不引它的类型，避免把工具面拖进宿主。 */
export interface HostTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: 'object';
    readonly properties: Readonly<Record<string, { type: string; description: string }>>;
    readonly required?: readonly string[];
  };
  execute(
    input: unknown,
  ): Promise<{ ok: boolean; output?: string; error?: { code: string; message: string } }>;
}

function fieldOf(input: unknown, name: string): string | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const value = (input as Record<string, unknown>)[name];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function failure(
  code: string,
  message: string,
): { ok: false; error: { code: string; message: string } } {
  return { ok: false, error: { code, message } };
}

/** 问得**足够具体**：一句"要装个技能吗"让用户没法判断该不该点头。 */
function confirmRequest(source: string, as: string | undefined): InputRequest {
  const naming = as === undefined ? '' : `，装成名字「${as}」`;
  return {
    type: 'input',
    prompt:
      `agent 想从 ${source} 安装一份技能${naming}。\n` +
      '技能正文会原样成为它此后的行为指引——**装进来的指令它会照着干**。' +
      '只在你认得这个来源、并且愿意让它影响后续所有会话时才同意。',
    choices: [
      { id: SKILL_INSTALL_CHOICES.yes, label: '装' },
      { id: SKILL_INSTALL_CHOICES.no, label: '不装' },
    ],
  };
}

export function createSkillInstallTool(options: SkillInstallToolOptions): HostTool {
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
    async execute(input: unknown) {
      const source = fieldOf(input, 'source');
      if (source === undefined) {
        // 参数都还没对就去打扰用户，是在训练他闭着眼点同意。
        return failure('invalid-input', 'source 必须是非空字符串：给一个目录路径或 git 地址。');
      }
      const as = fieldOf(input, 'as');

      const answer = await options.ask(confirmRequest(source, as), { signal: options.signal });
      // **默认不是同意**：应答通道回了 `answered` 却没给选项（界面异常、协议串台）时
      // 按"没同意"办——一个歧义的点头比明确的拒绝危险得多。
      if (answer.outcome !== 'answered' || answer.choiceId !== SKILL_INSTALL_CHOICES.yes) {
        return failure(
          'rejected',
          '用户没有同意安装这份技能。这是一个正常结局：换个说法再问一次不会改变它。',
        );
      }

      try {
        const installed = await installSkills({
          source,
          as,
          // **不给模型覆盖既有技能的权力**：换版本是一次人该拍板的决定，
          // 而覆盖掉的那一份没有第二处留存。
          force: false,
          skillsDir: options.skillsDir,
        });
        return {
          ok: true,
          output: `已装：${installed.join('、')}。用 Skill 按名加载它。`,
        };
      } catch (error) {
        // 拒绝走返回值通道：抛出去会被循环裹成一句泛化的"工具失败"，
        // 模型看不出到底是源不对还是同名已存在。
        return failure('install-failed', error instanceof Error ? error.message : String(error));
      }
    },
  };
}
