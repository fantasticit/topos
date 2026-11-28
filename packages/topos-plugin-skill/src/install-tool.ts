/**
 * `skill_install`：**给模型的**技能安装工具。
 *
 * ## 为什么它不在缺省工具表里，而由技能插件显式贡献
 *
 * 这是本仓库里最危险的一个工具：装一份技能等于**把第三方写的指令喂给模型，
 * 而它下一步就会照着干**。它与其余写入类工具的区别不是「能改文件」，是「能改自己」。
 * 因此它由插件目录决定装不装，不是 core 或宿主替它做的；插件贡献只消费通用的
 * `ToolExtensionContext`，不要求组合根 import 本包。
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
 * ## 那一次点头**不覆盖**沙箱模式
 *
 * 这条本仓此前没裁过，裁决是：**只读运行下，即便用户点头也不装**。
 *
 * 两者答的不是同一个问题，因此是合取不是析取——模式闸（`guardWriteMode`）答
 * 「这次运行允不允许写」，那是用户开跑前一次性设定的**上界**；点头答「这件具体
 * 的事你同意吗」，那是上界之内的**逐次准入**。上界为零时没有可批准的余量。
 *
 * 反过来让点头抬高上界，代价有三条，每条都不划算：
 *
 *  1. **弹窗的说服力由模型控制**：`source` 与 `as` 都是它给的字符串，而只读恰恰是
 *     「我不信任这一轮」时选的那一档。把最后一道闸交给一个可能已经被劫持的写手，
 *     只读就只剩一个名字。
 *  2. **界面上没有那句话**：composer 里的「只读」旁边没写「除了装技能」。
 *  3. **不对称**：判「不覆盖」的代价只是用户自己把档位调到 workspace-write，
 *     而拒绝理由已经指着那个开关；判「覆盖」的代价是这一档说的话和它做的事对不上，
 *     且没有任何地方会报错。
 *
 * 闸排在**问用户之前**：一次注定落不了盘的安装去弹窗，是在训练他闭着眼点同意
 * （与下面「参数都还没对就去打扰用户」同一条纪律）。
 *
 * ## 一处如实的局限
 *
 * 此工具的 git 克隆路径尚未接入宿主的受限 HTTP 端口，地址范围仍取决于主机网络。
 * 公开目录的浏览和下载已走受限端口，但不能据此声称 git 传输也受同样的域名限制。
 * 用户当次确认仍是 git 安装的授权闸门，必须说明具体来源。
 */
import type { InputRequest, InputResponder } from '@topos/core';
import { guardWriteMode } from '@topos/core/tool-guard';
import type { Tool, ToolContext, ToolResult } from '@topos/core';
import { toolFailure } from '@topos/core/extension';

import { SkillAlreadyInstalledError, installSkills } from './install.js';

/**
 * 安装实现从本模块一并转出。
 *
 * 它此前住在 core 的 `node/skill-install-tool.ts`，由 `@topos/core/skills` 这个
 * 子路径入口转出，理由是「插件在沙箱里够不着沙箱外的落点（`<home>/users/<uid>/skills`）」。
 * **那条理由随「只有一种插件、且与内核同信任级」的裁决失效了**
 * （`topos-pluggable-core/proposal.md` 的术语裁决段）：插件与 core 同进程同权限，
 * 不被沙箱隔离，闸口是装载时的授信而不是隔离。于是它跟着技能整块搬到这里，
 * core 的 `./skills` 子路径导出一并删掉。
 *
 * 仍然只开一个入口的理由**没变**：`topos skill add` 与本工具必须共用同一份
 * `installSkills`，各写一遍迟早出现「命令行拒绝覆盖而工具静默覆盖」。
 * 命令行与桌面宿主现在都从 `@topos/plugin-skill` 引它。
 */
export { SkillAlreadyInstalledError, installSkills, type InstallSpec } from './install.js';

/**
 * 压缩包的判别、后缀表与基名，一并从这个入口转出。
 *
 * 界面那一侧要它们：上传前先说清"这个后缀我不认"，比传完了再报错好；
 * 而"包名去掉后缀就是缺省技能名"这件事得两边一致，否则界面预览的名字与真正装出来
 * 的名字对不上。**不许在界面里再抄一份后缀表**——那是必然漂移的两份判定。
 */
export {
  ARCHIVE_SUFFIXES,
  archiveBaseName,
  isArchiveFile,
  type ExtractOptions,
} from './archive.js';

export const SKILL_INSTALL_TOOL_NAME = 'skill_install';

/** 源的三种形态，描述、参数说明与报错三处共用这一句。 */
const SOURCE_KINDS =
  '本地目录、压缩包（.zip / .tar.gz / .tgz / .tar）或 git 地址（https / ssh / git@）';

/**
 * 同意与拒绝各占一个选项。**摆放顺序是安全属性，见 `confirmRequest`。**
 *
 * 这里从前写着「没有默认项——回车不该等于同意」，**那句话不成立**：桌面那张选择卡
 * 有默认项，而它恒为 `choices[0]`（下面 `confirmRequest` 上写着来龙去脉）。
 *
 * 转出是刻意的：宿主界面与用例都得按同一个 id 认人，抄一份字面量过去，
 * 改名那天工具会在「用户明明点了同意」的情况下拒绝安装。
 */
export const SKILL_INSTALL_CHOICES = { yes: 'install', no: 'reject' } as const;

export interface SkillInstallToolOptions {
  /** 宿主的提问应答通道。**没有它就别注册本工具。** */
  readonly ask: InputResponder;
  /** 落点：用户级 `<home>/users/<uid>/skills`（`runtime.ts` 给），对所有工作区生效。 */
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
 *
 * ## 「暂不安装」排在第一位，这是安全属性不是排版
 *
 * 桌面那张选择卡（`topos-app` 的 `ComposerChoiceCard`）挂载时**无条件**
 * `setActive(0)`、卡片一出现即抢焦点、空草稿回车直接提交高亮项——**于是
 * `choices[0]` 就是"随手一个回车"的落点**。同意排第一的话，一次肌肉记忆的回车
 * 就把一份第三方写的指令装成了此后所有会话的行为指引。
 *
 * 这与 `@topos/plugin-subagent` 的 `confirmRequest` 是**同一个 bug、同一种修法**
 * （那边先修的，这边照办）。技能安装比派子代理更不可逆：子代理这一轮就收尾了，
 * 而技能正文会一直留在 `<home>/users/<uid>/skills` 里影响后面每一次会话。
 *
 * 命令行那一侧两道闸的按法也因此对齐：两道题都不带 `allowCustom`，
 * 提示都是「按序号选择」，`1` 就是第一项——`:1` 那种写法只留给真正要自由文本的题
 * （MCP 的 elicitation）。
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
    /*
     * **拒绝在前、同意在后。** 顺序即默认项，理由见上。换回去的后果由
     * `skill-install-tool.test.ts` 里那条「第一个选项是不装那个」当场打出来。
     */
    choices: [
      { id: SKILL_INSTALL_CHOICES.no, label: '暂不安装' },
      { id: SKILL_INSTALL_CHOICES.yes, label: '安装' },
    ],
  };
}

export function createSkillInstallTool(options: SkillInstallToolOptions): Tool {
  return {
    name: SKILL_INSTALL_TOOL_NAME,
    uiPresentation: { title: '安装技能', tone: 'rose', icon: 'download' },
    description:
      `从${SOURCE_KINDS}安装技能到用户级技能目录，对所有工作区生效；源里有多份技能时全部安装。` +
      '每次都需用户当场同意，被拒即失败，不要重试。装完用 Skill 按名加载。',
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string', description: `${SOURCE_KINDS}。` },
        as: {
          type: 'string',
          description: '装成什么名字。缺省用源里的名字；源里有多份技能时不能指定。',
        },
      },
      required: ['source'],
    },
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      // **模式闸排在问用户之前**：只读是这次运行的属性，点头改不了它，
      // 而一次注定落不了盘的弹窗只会训练用户闭着眼点同意（理由见文件头）。
      const forbidden = guardWriteMode(context.policy, SKILL_INSTALL_TOOL_NAME);
      if (forbidden !== undefined) {
        return forbidden;
      }
      const source = stringField(input, 'source');
      if (source === undefined) {
        // 参数都还没对就去打扰用户，是在训练他闭着眼点同意。
        return toolFailure('invalid-input', `source 必须是非空字符串：${SOURCE_KINDS}。`);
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
        return toolFailure('command-failed', '用户没有同意安装这份技能。不要再问。');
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
        if (error instanceof SkillAlreadyInstalledError) {
          // 本工具没有覆盖参数（`force: false` 写死），出路只有换名或请用户动手。
          return toolFailure(
            'command-failed',
            `${error.message}本工具不能覆盖。用 as 换一个名字，或请用户自行替换。`,
          );
        }
        return toolFailure(
          'command-failed',
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  };
}
