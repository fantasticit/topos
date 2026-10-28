/**
 * 把桌面客户端的**外观**开给模型：列主题 / 存主题 / 换主题 / 改排版。
 *
 * ## 「模型可见即已记录」
 *
 * 工具的描述与参数说明是**静态常量**，不在装配时按当前主题列表拼一句话。拼了的话
 * 模型请求里就有了一段无法从会话日志重建的文字——那正是这条不变量禁的事。变的东西
 * （有哪些主题、当前是哪个）走 `theme_list` 的**返回值**，那是落进会话事件的。
 *
 * ## 会写盘的那三件受**同一道**模式闸管
 *
 * `theme_save` / `theme_apply` / `theme_typography` 都往用户层主题目录落字节，
 * 因此它们和 core 的 `Write` / `Edit` 一样，先过 `guardWriteMode`。**闸是 core 那一份，
 * 不在这里另写一句**：本仓反复吃亏于「同一件事两份实现然后漂移」，而这次漂移的形态
 * 已经实测出来了——`Write` 带 `scope: 'runtime'` 写主题目录被只读挡住，`theme_save`
 * 写同一片地方不挡。
 *
 * 三条随之而来的裁决：
 *
 *  1. **`execute` 必须收 `ToolContext`。** 只收 `input` 的签名结构上就看不到 `policy`
 *     ——一件看不见策略的工具，无论多小心都不可能守住策略。
 *  2. **闸排在所有判定之前**，包括排在问用户之前。只读是这次运行的属性，与参数、
 *     与路径都无关；而先弹一次注定落不了盘的窗，是在训练用户闭着眼点同意。
 *  3. **点头不覆盖模式。** 模式闸答「这次运行允不允许写」，那是用户开跑前一次性
 *     设定的上界；点头答「这件具体的事你同意吗」，那是上界之内的逐次准入。
 *
 * `theme_list` 不过闸：它只读盘，而只读档的字面语义就是「读得，写不得」。
 *
 * ## 一条如实的局限
 *
 * 客户端自带的那几套内置样式（清晰 / 纸张 / 墨水……）**不在本包的账上**：它们是
 * 界面包里的常量，宿主与本包一个都不认识。在这里抄一份 id 列表就是两处必然漂移的
 * 定义，所以不抄——模型换不到内置样式，但它可以用 `theme_save` 自己配一套再换过去，
 * 而明暗（`scheme`）本来就是宿主记的，照常切得动。
 */
import type { Tool, ToolContext, ToolResult } from '@topos/core';
import { guardWriteMode } from '@topos/core/tool-guard';

import {
  APP_THEME_CHOICES,
  THEME_APPLY_TOOL_NAME,
  THEME_LIST_TOOL_NAME,
  THEME_SAVE_TOOL_NAME,
  THEME_TYPOGRAPHY_TOOL_NAME,
  type AppThemeConfig,
} from './config.js';
import { createSaveTool } from './save.js';
import { readUserSkin, readUserSkins } from './store.js';
import { createTypographyTool } from './typography.js';

export function failure(output: string): ToolResult {
  return { ok: false, code: 'invalid-input', output };
}

export function stringField(input: unknown, name: string): string | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const value = (input as Record<string, unknown>)[name];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/**
 * 问用户一次，答「他同意了没有」。`theme_apply` 与 `theme_typography` 共用这一道。
 *
 * **默认不是同意**：应答通道回了 `answered` 却没给选项（界面异常、协议串台）时
 * 按「没同意」办——一个歧义的点头比明确的拒绝危险得多。
 *
 * ## 拒绝在前、同意在后
 *
 * 桌面那张选择卡（`topos-app` 的 `ComposerChoiceCard`）挂载时无条件 `setActive(0)`、
 * 卡片一出现即抢焦点、空草稿回车直接提交高亮项——**`choices[0]` 就是"随手一个回车"
 * 的落点**。全仓带 `choices` 的确认闸恰好三道（本包、`@topos/plugin-subagent` 的
 * `confirmRequest`、`@topos/plugin-skill` 的 `install-tool.ts`），**三道同一个顺序**：
 * 顺序是安全属性，不是排版。
 *
 * **换外观确实比装技能可逆得多**（点错了再换回来即可，没有任何持久授权含义），
 * 所以这里对齐的理由不是风险量级，是**一致性本身**：同一类闸留两种顺序，用户在
 * 一个宿主里养成的肌肉记忆到另一道闸上就是反的，而下一个照着"同一条规矩"改代码的
 * 人会先信注释、后发现两边不一样。
 *
 * 标签一并从「换 / 不换」抬到企业级措辞（`control/rules/user-facing-copy.md` 第二条禁口语），
 * 与 `skill_install` 那次从「装 / 不装」抬上去是同一刀。**动词落在「更改」上**：
 * 这道闸同时服务换主题与改字体字号，写「切换」对后者不成立。
 */
export async function consented(config: AppThemeConfig, prompt: string): Promise<boolean> {
  const answer = await config.ask(
    {
      type: 'input',
      prompt,
      choices: [
        { id: APP_THEME_CHOICES.no, label: '暂不更改' },
        { id: APP_THEME_CHOICES.yes, label: '更改' },
      ],
    },
    { signal: config.signal },
  );
  return answer.outcome === 'answered' && answer.choiceId === APP_THEME_CHOICES.yes;
}

/**
 * 用户没点头。**码是 `command-failed`，因而计入失败预算**——不计的话，模型可以对着
 * 同一套主题反复弹窗，而用户每拒绝一次都换来下一次打扰。
 */
export function declined(): ToolResult {
  return {
    ok: false,
    code: 'command-failed',
    output: '用户没有同意改外观。这是一个正常结局：换个说法再问一次不会改变它。',
  };
}

function listTool(config: AppThemeConfig): Tool {
  return {
    name: THEME_LIST_TOOL_NAME,
    uiPresentation: { title: '查看主题', tone: 'indigo', icon: 'palette' },
    description:
      '列出这台机器上存着的桌面主题、当前生效的那一个，以及用户此刻的字体与字号。' +
      '改外观之前先调它：主题标识是 theme_apply 唯一认的东西，不要凭印象猜。',
    inputSchema: { type: 'object', properties: {} },
    execute(): Promise<ToolResult> {
      /*
       * **读不出来的那些也报给模型。**
       *
       * `.topos` 对模型可写，于是它绕开本工具、直接 `Write` 一份 `theme.json` 是走得
       * 通的——而那份文件不过结构校验也不过对比度门槛。不报的话主题就是不出现，
       * 盘上有文件、清单里没有它、没有任何一句话，模型只会把同样的东西再写一遍。
       *
       * 一条都没有时**整个键不出现**：每轮挂一个空数组等于让模型反复读「没有坏主题」，
       * 那是纯噪声，而它的上下文是要花钱的。
       */
      const rejected: { id: string; reason: string }[] = [];
      const themes = readUserSkins(config.themes, (id, reason) => {
        rejected.push({ id, reason });
      });
      const current = config.appearance.read();
      const body = {
        current: {
          ...(current.skinId === undefined ? {} : { skinId: current.skinId }),
          ...(current.scheme === undefined ? {} : { scheme: current.scheme }),
          ...(current.font === undefined ? {} : { font: current.font }),
          ...(current.typeSize === undefined ? {} : { typeSize: current.typeSize }),
          /*
           * **后加的四格也要报。** 与下面那条主题字段同一个理由：模型改完之后
           * 在这里看不见自己改过什么，就会再改一遍，然后以为没生效。
           */
          ...(current.monoFont === undefined ? {} : { monoFont: current.monoFont }),
          ...(current.codeSize === undefined ? {} : { codeSize: current.codeSize }),
          ...(current.motion === undefined ? {} : { motion: current.motion }),
          ...(current.fontSmoothing === undefined ? {} : { fontSmoothing: current.fontSmoothing }),
        },
        themes: themes.map((skin) => ({
          id: skin.id,
          name: skin.name,
          appearance: skin.appearance,
          colors: skin.colors,
          /*
           * **四组新字段跟着一起报。** 不报的话，模型改完字体、下一轮列出来看不见
           * 自己改过什么，于是它会再写一遍——而 `theme_save` 拒绝重名，它会以为
           * 存不进去。
           */
          ...(skin.fonts === undefined ? {} : { fonts: skin.fonts }),
          ...(skin.typeScale === undefined ? {} : { typeScale: skin.typeScale }),
          ...(skin.radius === undefined ? {} : { radius: skin.radius }),
          ...(skin.tones === undefined ? {} : { tones: skin.tones }),
          ...(skin.aliases === undefined ? {} : { aliases: skin.aliases }),
        })),
        ...(rejected.length === 0 ? {} : { rejected }),
      };
      return Promise.resolve({ ok: true, output: JSON.stringify(body, null, 2) });
    },
  };
}

/** 这次要改的几项，人话写法；问句与回执共用，两边说的是同一份清单。 */
function applyParts(id: string | undefined, scheme: string | undefined): string {
  return [
    ...(id === undefined ? [] : [`主题换成「${id}」`]),
    ...(scheme === undefined ? [] : [`明暗换成 ${scheme === 'dark' ? '深色' : '浅色'}`]),
  ].join('，');
}

/**
 * 换主题这一问。**问得足够具体**：一句「要换个主题吗」让用户没法判断该不该点头，
 * 而这一刻他看得见的还是旧主题——点头之后屏幕会整个变样。
 * 措辞按 `control/rules/user-facing-copy.md`：不自称 agent。
 */
function applyPrompt(id: string | undefined, scheme: string | undefined): string {
  return `将更改外观：${applyParts(id, scheme)}。确认后界面立即变化。`;
}

function applyTool(config: AppThemeConfig): Tool {
  return {
    name: THEME_APPLY_TOOL_NAME,
    uiPresentation: { title: '切换主题', tone: 'indigo', icon: 'paintbrush' },
    description:
      '把桌面客户端切到某一套主题、或只切明暗。**每一次都要用户当场同意**，' +
      '他拒绝时本次调用即失败——那是正常结局，不要换个说法重试。' +
      `主题标识必须来自 ${THEME_LIST_TOOL_NAME}；客户端自带的那几套内置样式不在这里，换不到。` +
      `字体与字号不在这件工具上，它们与主题是两件事——那件是 ${THEME_TYPOGRAPHY_TOOL_NAME}。`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: `要切过去的主题标识，取自 ${THEME_LIST_TOOL_NAME}。` },
        scheme: { type: 'string', description: 'light 或 dark。只切明暗时可以单给这一项。' },
      },
    },
    execute: (input: unknown, context: ToolContext) => applyTheme(config, input, context),
  };
}

/**
 * 真的切一次。
 *
 * 四段顺序不能换：**先答这次运行允不允许写，再把参数挑干净，再问用户，最后才落盘**。
 * 参数都还没对就去弹窗，是在训练用户闭着眼点同意——而主题标识是模型自己编的，
 * 拼错很常见；同理，一次注定落不了盘的只读运行更不该弹窗。
 */
async function applyTheme(
  config: AppThemeConfig,
  input: unknown,
  context: ToolContext,
): Promise<ToolResult> {
  const forbidden = guardWriteMode(context.policy, THEME_APPLY_TOOL_NAME);
  if (forbidden !== undefined) {
    return forbidden;
  }
  const id = stringField(input, 'id');
  const scheme = stringField(input, 'scheme');
  if (id === undefined && scheme === undefined) {
    return failure(
      `id 与 scheme 至少给一个，否则这次调用什么都不做。先调 ${THEME_LIST_TOOL_NAME} 看看有什么。`,
    );
  }
  if (scheme !== undefined && scheme !== 'light' && scheme !== 'dark') {
    return failure(`scheme 只能是 light 或 dark，收到 ${scheme}。`);
  }
  if (id !== undefined && readUserSkin(config.themes, id) === undefined) {
    return failure(
      `没有叫 ${id} 的主题。先调 ${THEME_LIST_TOOL_NAME} 看看存着哪些，或者用 ${THEME_SAVE_TOOL_NAME} 造一套。`,
    );
  }
  if (!(await consented(config, applyPrompt(id, scheme)))) {
    return declined();
  }
  /*
   * **只带这次要改的两项**，用户调过的字号与字体原样留着（端口的 `write` 是合并的）。
   * 整份覆盖的话，一次换肤会把它们悄悄抹回缺省——那正是这两件工具分开的理由。
   */
  config.appearance.write({
    ...(id === undefined ? {} : { skinId: id }),
    ...(scheme === undefined ? {} : { scheme: scheme as 'light' | 'dark' }),
  });
  config.onApplied();
  return { ok: true, output: `已生效：${applyParts(id, scheme)}。` };
}

/** 造出四件工具。**顺序固定**：列 → 存 → 换 → 排版。 */
export function createAppThemeTools(config: AppThemeConfig): readonly Tool[] {
  return [
    listTool(config),
    createSaveTool(config),
    applyTool(config),
    createTypographyTool(config),
  ];
}
