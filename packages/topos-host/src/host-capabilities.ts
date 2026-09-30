/**
 * 桌面宿主的**可选能力开关**：哪些工具面这次装、哪些不装。
 *
 * 从 `host.ts` 分出来是因为那份文件已到有效行上限，而这一块本来就自成一件事——
 * 它只认环境变量，不认宿主实例。
 */
import type { ModelBindingSlot } from '@topos/core';
import { IMAGE_GENERATION_MODEL_SLOT } from '@topos/plugin-image-generation';
import { IMAGE_UNDERSTANDING_MODEL_SLOT } from '@topos/plugin-image-understanding';
import { MEMORY_EMBEDDING_MODEL_SLOT, MEMORY_ORGANIZER_MODEL_SLOT } from '@topos/plugin-memory';
import { DESKTOP_PET_PLUGIN_ID } from '@topos/plugin-desktop-pet';
import { TRAJECTORY_CAPABILITY_ID, TRAJECTORY_PLUGIN_ID } from '@topos/plugin-trajectory';

/**
 * 可选能力的开关：**缺省全开**，显式关掉才关。
 *
 * 键名与命令行那边**刻意同名**：同一台机器上两个宿主对同一句话的理解必须一致，
 * 否则用户会遇到"命令行里关掉了，桌面上还开着"。两份常量各自定义而不共享，
 * 是因为它们分别是两个宿主自己的环境契约（`@topos/core` 不读环境变量）。
 */
export const HOST_ENV_KEYS = {
  work: 'TOPOS_WORK',
  externalAgent: 'TOPOS_EXTERNAL_AGENT',
  subagent: 'TOPOS_SUBAGENT',
  workflow: 'TOPOS_WORKFLOW',
  /*
   * **这里从前有一条 `team: 'TOPOS_TEAM'`，它是假的。**
   *
   * 全仓没有任何一处拿它走过 `capabilityEnabled`，而 `TOPOS_TEAM` 在这个宿主里
   * 根本不是布尔开关——`session-team.ts` 把它当**团队名**读（会话没选过时的初始值）。
   * 留着它的后果是：谁按这张表去写「关掉团队」，写出来的是 `TOPOS_TEAM=0`，
   * 于是宿主会去找一个名叫 `0` 的团队并抛 `TEAM_NOT_FOUND`。
   */
  skillInstall: 'TOPOS_SKILL_INSTALL',
  /**
   * **桌面外观**：让不让模型列 / 存 / 换主题、改字体字号（`@topos/plugin-app-theme`）。
   *
   * 只有这个宿主有它，命令行那边没有对应的键——命令行没有外观可改。缺省开：
   * 换主题要用户当场点头，而"模型碰不了外观"这件事在界面上同样没有任何现象，
   * 缺省关的话用户只会得到一句"我做不到"。
   *
   * **它现在同时进了 `CAPABILITY_BLOCKS`**，于是这一条从「唯一的开关」降格成
   * 「部署方那一档」：拨过即锁死，没拨过用户在界面上说了算。理由见那张表里
   * `app-theme` 那一格——在此之前，桌面客户端的用户事实上关不掉它。
   */
  desktopTheme: 'TOPOS_DESKTOP_THEME',
  /*
   * **这里从前还有一条 `autoCompact: 'TOPOS_CONTEXT_AUTO_COMPACT'`，它是唯一一个
   * 不拨即关的。**
   *
   * 那一档的理由本身没错（自动压缩会**改写模型看到的历史**，默认打开等于既有会话
   * 在用户不知情下被折叠），错的是它的落点：桌面客户端的用户根本不会去设环境变量，
   * 于是压力一直在检测、检测到了却什么都不做——功能看着有，其实没有。
   *
   * 现在它**自主侦测**（知道上下文窗口就压，见 `run-wiring.ts` 的 `contextConfigOf`），
   * 那条顾虑改由两件用户看得见的东西扛：压缩发生时转录里有一条
   * `topos.context.compacted`，以及桌面配置里那一格（`desktop.remember-auto-compact`）。
   *
   * 别把它加回来：一个"缺省关、只能靠环境变量打开"的开关，在这个宿主上等于没有。
   */
} as const;

/** 关得掉：`0` / `false` / `off` / 空串都算关。其余（含没设）算开。 */
export function capabilityEnabled(
  env: Readonly<Record<string, string | undefined>>,
  key: string,
): boolean {
  const raw = env[key];
  if (raw === undefined) {
    return true;
  }
  return !isOff(raw);
}

/*
 * **这里从前还有一个 `capabilityOptedIn`（不拨即关）。**
 *
 * 它只有一个调用者——自动压缩——而那一档已经改成自主侦测。留着一个零调用者的
 * "缺省关"辅助函数，等于给下一个开关备好了一条错误的默认极性：这个宿主上
 * "缺省关、靠环境变量打开"就是"永远关着"，因为用户不设环境变量。
 */

function isOff(raw: string): boolean {
  const normalized = raw.trim().toLowerCase();
  return normalized === '0' || normalized === 'false' || normalized === 'off' || normalized === '';
}

// ── 十八个能力块 ──────────────────────────────────────────────────────────

/**
 * 一个能力块。**与运行时装进来的内核级插件是两种东西**，别混着看：
 *
 * |            | 能力块（本文件）              | 内核级插件（`kernel-trust.ts`）  |
 * | ---------- | ----------------------------- | -------------------------------- |
 * | 装载       | 编译期链接，组合根装配        | 运行时从 `<home>/plugins/` 发现   |
 * | 缺省       | **全开**                      | **不加载**（没批过就不装）        |
 * | 那一下     | 可来回拨，下次运行生效        | **不可逆的授信**，当场 `import`   |
 *
 * 两者同进程、同信任级——差别不在权限，在那一下是不是收得回来。
 *
 * `requires` 只写**运行时**依赖，不是照抄 `package.json`：`@topos/plugin-context`
 * 的那条 `@topos/plugin-work` 只出现在它的用例里，`@topos/plugin-workflow` 与
 * `@topos/plugin-team` 引 `@topos/plugin-subagent` 也只是为了一个指派键与一条禁令
 * （成员不许派子代理）——两者在运行期都不要求对方装着。照抄依赖表会得到一张
 * **比事实更严**的图，而它的后果同样不响：用户关掉子代理，流程跟着消失。
 */
export interface CapabilityBlock {
  readonly id: string;
  readonly packageName: string;
  /** 部署方的那一档。**没有环境键就是只由用户偏好决定**。 */
  readonly envKey?: string | undefined;
  /** 运行时依赖，且**必须排在自己前面**（声明序即拓扑序，解析只走一趟）。 */
  readonly requires: readonly string[];
  /** 停不了的理由。**有值即界面不给开关**，理由要摆给用户看。 */
  readonly pinned?: string | undefined;
  /**
   * **这一块要用哪几个模型**，由提供它的那个插件包声明（`models: [XXX_MODEL_SLOT]`）。
   *
   * 引插件导出的那个常量，**不许抄字面量**：抄错一个字的后果是用户在界面上把模型
   * 指派给了甲，而装配去读乙——能力页显示「已配置」，工具却始终不在模型手里。
   *
   * 有槽而槽没绑时，`capabilityStatesOf` 自动生成那句「拨到开了，为什么还是没生效」
   * （从前那是每块能力手写的一个 `needsConfig` 字符串）。于是再加一块要模型的能力，
   * 这句话自动就有了，而不是等着谁想起来写。
   */
  readonly models?: readonly ModelBindingSlot[] | undefined;
}

/**
 * **声明顺序即拓扑序**（有用例守着）：`work` 是另外三块的地基，排第一。
 *
 * 四块钉死的理由都是同一条形态——关掉之后**界面不报错、只是变空**：
 * 它们各自撑着这个宿主的一整块界面与一批 RPC，而模型那边只会如实回答"我做不到"。
 */
export const CAPABILITY_BLOCKS: readonly CapabilityBlock[] = Object.freeze([
  Object.freeze({
    id: 'work',
    packageName: '@topos/plugin-work',
    envKey: HOST_ENV_KEYS.work,
    requires: Object.freeze([]),
  }),
  Object.freeze({
    id: 'subagent',
    packageName: '@topos/plugin-subagent',
    envKey: HOST_ENV_KEYS.subagent,
    requires: Object.freeze(['work']),
  }),
  Object.freeze({
    id: 'external-agent',
    packageName: '@topos/plugin-external-agent',
    envKey: HOST_ENV_KEYS.externalAgent,
    requires: Object.freeze(['work']),
  }),
  Object.freeze({
    id: 'team',
    packageName: '@topos/plugin-team',
    requires: Object.freeze(['work']),
  }),
  Object.freeze({
    id: 'workflow',
    packageName: '@topos/plugin-workflow',
    envKey: HOST_ENV_KEYS.workflow,
    requires: Object.freeze(['work']),
  }),
  Object.freeze({
    id: 'memory',
    packageName: '@topos/plugin-memory',
    requires: Object.freeze([]),
    pinned: '桌面客户端的核心能力之一：停用后，模型将无法记住此前对话中确认过的事实。',
    models: Object.freeze([MEMORY_EMBEDDING_MODEL_SLOT, MEMORY_ORGANIZER_MODEL_SLOT]),
  }),
  Object.freeze({
    id: 'context',
    packageName: '@topos/plugin-context',
    requires: Object.freeze([]),
    pinned:
      '超长内容的转存与回读依赖此项，而转存默认启用。停用后，一次较大的工具输出即可占满' +
      '上下文并导致会话中断。是否自动压缩上下文是另一项独立设置，不由此项控制。',
  }),
  Object.freeze({
    id: 'artifact',
    packageName: '@topos/plugin-artifact',
    requires: Object.freeze([]),
    pinned: '对话中的产物卡片与「资料库」页均依赖此项，停用后这两处将没有任何内容可显示。',
  }),
  Object.freeze({
    id: 'skill',
    packageName: '@topos/plugin-skill',
    requires: Object.freeze([]),
    pinned: '「插件 → 技能」、技能安装与模型对技能的装载依赖此项，停用后这几处将同时失效。',
  }),
  Object.freeze({
    id: 'mcp',
    packageName: '@topos/plugin-mcp',
    requires: Object.freeze([]),
  }),
  Object.freeze({
    id: 'connectors',
    packageName: '@topos/plugin-assistant-channels',
    requires: Object.freeze([]),
  }),
  /*
   * **桌面宠物。** 它的开关管的是一整块可见能力：目录、设置入口、输入框挂件与独立窗口。
   * 不钉死、没有环境变量；桌面客户端里的用户偏好是唯一判据。与多数只改变下一次 agent
   * 装配的能力不同，页面收到停用回执后必须立即卸载插件贡献并隐藏原生桌宠窗口。
   */
  Object.freeze({
    id: 'desktop-pet',
    packageName: DESKTOP_PET_PLUGIN_ID,
    requires: Object.freeze([]),
  }),
  /*
   * **桌面外观。**
   *
   * 它在本轮之前**只有 `TOPOS_DESKTOP_THEME` 一个环境变量**，也就是说桌面客户端的
   * 用户事实上关不掉它：他不会去设环境变量。而这块能力的性质恰恰要求关得掉——它让
   * 模型改用户这台机器长什么样，是「我不想让它碰这个」最典型的那一类。
   *
   * 主题选择器不是第二个开关：那一格答的是「用哪一套主题」，与「模型许不许碰外观」
   * 是两个问题。`capabilityStatesOf` 的优先级（钉死 > 环境变量 > 用户偏好 > 缺省开）
   * 正是为「部署方拨过就锁死、没拨过用户说了算」设计的，界面上还说得出 `lockedBy`。
   *
   * **不 `pinned`**：关掉它之后界面一点都不空——那四件工具只是从模型手里消失，
   * 用户自己在设置里照常换主题、调字号。这与 `artifact` / `skill` 那种「关掉等于把
   * 一半界面变成空的」不是一回事。
   */
  Object.freeze({
    id: 'app-theme',
    packageName: '@topos/plugin-app-theme',
    envKey: HOST_ENV_KEYS.desktopTheme,
    requires: Object.freeze([]),
  }),
  /*
   * **图像理解与图像生成。这里从前是一格叫 `vision` 的，现在是两格。**
   *
   * 一格表达不了两件事。「能识图的模型一般也能生图」不成立：Claude 全系不生图；
   * GPT-4o 看得了图，生图要 `gpt-image-1` 走另一个端点；只有 Gemini flash-image 那类
   * 能在 chat 里直接出图。**能不能、哪个模型、哪个端点是三件各不相同的事**，加上一条
   * 只有生图才有的——**它会往盘上写字节**，因此过 `guardWriteMode`，而识图不过。
   *
   * 合成一格的后果是用户报过的那个：那一格的「还差一件配置」只能写成「尚未指定视觉
   * **或**生图模型」，于是一个只配了看图的人看到一行「已启用」，而 `image_generate`
   * 不在模型手里，**没有任何一处说得出为什么**。
   *
   * 这两格的 `needsConfig` 由 `capabilityStatesOf` 按「声明了模型槽、而槽没绑」自动生成，
   * 不是手写字符串——于是再加一块要模型的能力时，那句话自动就有了。
   *
   * **不 `pinned`**：关掉之后界面一点都不空——那件工具只是从模型手里消失，用户照常在
   * 这张卡片上指派模型。与 `artifact` / `skill` 那种「关掉等于把一半界面变成空的」
   * 不是一回事。
   */
  Object.freeze({
    id: 'image-understanding',
    packageName: '@topos/plugin-image-understanding',
    requires: Object.freeze([]),
    models: Object.freeze([IMAGE_UNDERSTANDING_MODEL_SLOT]),
  }),
  Object.freeze({
    id: 'image-generation',
    packageName: '@topos/plugin-image-generation',
    requires: Object.freeze([]),
    models: Object.freeze([IMAGE_GENERATION_MODEL_SLOT]),
  }),
  /*
   * **知识库**（`@topos/plugin-wiki`）：工作区里一份由模型维护、由人阅读的 wiki。
   *
   * **`requires` 是空的，而这不是省事。** 它长在沙箱根下的 `wiki/`，用的是通用文件
   * 工具够得着的那棵目录树；它不记工作项、不派子代理、不进黑板，与 `work` 那条
   * 地基没有任何关系。照着"看起来相关"去写一条依赖，得到的是一张比事实更严的图，
   * 而它的后果同样不响：用户关掉工作项，知识库跟着消失。
   *
   * **没有环境键**：本轮不给它部署方那一档。加一个"缺省开、只能靠环境变量关"的键，
   * 在这个宿主上等于给了一个没人会用的开关（用户不设环境变量），而界面上那一格
   * 已经关得掉了——多一处能让同一件工具消失的地方，只会让"这次是哪一个在起作用"
   * 变得答不出来。
   *
   * **不 `pinned`**：关掉之后界面一点都不空。那几件工具只是从模型手里消失，
   * 而 `wiki/` 是普通目录，用户照常拿编辑器读、拿 git 看历史。这与 `artifact` /
   * `skill` 那种「关掉等于把一半界面变成空的」不是一回事。
   *
   * **也没有 `models`**：它一个模型都不额外要。整理那一步是主模型自己做的
   * （`ToolContext` 上没有模型客户端，见那个包的 `index.ts` 文件头那句诚实话）。
   */
  Object.freeze({
    id: 'wiki',
    packageName: '@topos/plugin-wiki',
    requires: Object.freeze([]),
  }),
  /*
   * **定时任务**（`@topos/plugin-automation`）：由用户预先定义、到点由后台服务
   * 无人值守执行的那些运行。
   *
   * **`requires` 是空的，而这不是省事。** 看起来最像的那条依赖是团队——一条任务
   * 可以召唤一个专家或一个专家团。但那条依赖已经有人守着，而且守得比这里好：
   * 一条召唤了团队的任务在团队被停用时，`run-wiring.ts` 的 `assertSummonCapable`
   * 抛 `SUMMON_NEEDS_CAPABILITY`——**失败是响的、一次运行一条、用户读得懂**。
   * 写成 `requires: ['team']` 得到的是级联关闭：用户关掉团队，**全部定时任务连同
   * 没召唤过团队的那些一起停摆**，而界面上只会说一句"被团队带着关了"。那正是本表
   * 头注警告的"比事实更严的图"。
   *
   * **不 `pinned`。** `pinned` 的语义是"关不掉"（`selfEnabledOf` 里它一有值就
   * `return true`，用户偏好那一份根本不看），字段注释写着"有值即界面不给开关"。
   * 而这一块恰恰是"我不想让它在我不在场时替我跑东西"最典型的那一类——关得掉是它
   * 的要求，不是它的缺陷。关掉之后界面一点都不空：那一页照常列得出已建的任务，
   * 只是不再有新的触发被交付。
   *
   * **没有环境键**：与 `wiki` 同一条理由。桌面客户端的用户不会去设环境变量，
   * 而界面上那一格已经关得掉了；多一处能让同一件事消失的地方，只会让"这次是哪一个
   * 在起作用"变得答不出来。
   *
   * **也没有 `models`**：任务跑起来用的是那次运行自己的模型档案
   * （`AutomationTask.modelProfileId`，缺省取装配的默认档案），不额外要一个。
   */
  Object.freeze({
    id: 'automation',
    packageName: '@topos/plugin-automation',
    requires: Object.freeze([]),
  }),
  /*
   * **轨迹。** 它只读既有会话日志，不向模型加工具、提示词或第二份状态。
   * 关掉后只隐藏当前会话的轨迹视图；对话、日志与运行本身均不受影响。
   */
  Object.freeze({
    id: TRAJECTORY_CAPABILITY_ID,
    packageName: TRAJECTORY_PLUGIN_ID,
    requires: Object.freeze([]),
  }),
]);

/** 一个能力块这一轮的处境。**每一档都说得出理由**，不留"就是没装上"。 */
export interface CapabilityState {
  readonly id: string;
  readonly packageName: string;
  /** 级联之后的最终结论：这一轮到底装不装。 */
  readonly enabled: boolean;
  /** 它自己那一档。与 `enabled` 不同时说明是被地基带着关的。 */
  readonly selfEnabled: boolean;
  readonly requires: readonly string[];
  readonly pinned?: string | undefined;
  /** 被哪个环境变量锁死。有值即界面不该给开关——那是部署方的决定。 */
  readonly lockedBy?: string | undefined;
  /** 被哪一块带着关了。有值即"它自己是开的，地基关着"。 */
  readonly blockedBy?: string | undefined;
  /**
   * **开着，但还差一件配置**，因此工具仍然不在模型手里。有值即把这句话摆给用户看。
   *
   * 与 `pinned` / `lockedBy` / `blockedBy` 的分工：那三个回答"这一格为什么拨不动 /
   * 为什么是关的"，这一个回答"拨到开了，为什么还是没生效"。
   */
  readonly needsConfig?: string | undefined;
  /**
   * 这一块要的模型，**以及它现在指到哪个档案**。界面据它在能力卡片上摆下拉。
   *
   * 有槽的块才有这个字段。`profileId` 为 `null` 即还没指派——那正是上面那句
   * `needsConfig` 的来源。
   */
  readonly models?: readonly CapabilityModelBinding[] | undefined;
}

/** 一格模型槽在这一刻的处境：**要什么** + **现在指到哪**。 */
export interface CapabilityModelBinding extends ModelBindingSlot {
  /** 当前指派的档案 id。`null` = 还没指派。 */
  readonly profileId: string | null;
}

export interface CapabilityResolution {
  readonly env: Readonly<Record<string, string | undefined>>;
  /** 用户在界面上停用过的那些（落盘在 `capability-state.ts`）。 */
  readonly disabled: ReadonlySet<string>;
  /**
   * **模型指派表**：绑定键 → 档案 id（`ModelProfileDoc.bindings` 原样）。
   *
   * **缺省当作"都没指派"**：调用方不给这份事实时，有模型槽的块会如实说"还差一件
   * 配置"。反过来（默认当作配好了）会让界面在真的没配时保持沉默，而那正是用户报的
   * 那个形态——能力看着开着，工具却不在。
   *
   * 这里收的是**一整张表**而不是「哪些块配好了」那种布尔集合：界面要在卡片上把
   * 当前选中的那个档案显示出来，一个布尔说不出「选的是哪一个」。
   */
  readonly modelBindings?: Readonly<Record<string, string>> | undefined;
}

/**
 * 这一块的模型槽现在各指到哪，以及**还差没差**。
 *
 * 「差」的判据是**任意一格没指派**：一块声明了两个模型的能力，只配了一个仍然跑不起来，
 * 而那时界面必须还在说"还差一件配置"——否则又回到"看着开着、工具却不在"。
 */
function modelStateOf(
  block: CapabilityBlock,
  bindings: Readonly<Record<string, string>>,
): { readonly models?: readonly CapabilityModelBinding[]; readonly missing: boolean } {
  if (block.models === undefined || block.models.length === 0) {
    return { missing: false };
  }
  const models = block.models.map((slot) => ({
    ...slot,
    profileId: bindings[slot.key] ?? null,
  }));
  return {
    models,
    missing: models.some((one) => one.optional !== true && one.profileId === null),
  };
}

/**
 * 「拨到开了，为什么还是没生效」那句话。
 *
 * **算出来而不是每块手写一个字符串**：手写的那种在加第三块能力时会被忘掉，而漏掉的
 * 现象是一行写着「已启用」的能力，模型手里却一件工具都没有，界面上一个字都不说。
 *
 * 三段齐全（`rules/user-facing-copy.md`）：发生了什么、为什么、下一步在界面上真实存在
 * 的哪个位置——那个位置就是用户此刻正看着的这张卡片。
 */
function needsConfigTextOf(models: readonly CapabilityModelBinding[]): string {
  const names = models
    .filter((one) => one.profileId === null)
    .map((one) => `「${one.label}」`)
    .join('、');
  return `尚未指定${names}，相应功能不会出现。请在本卡片中选择一个模型档案；若没有可选项，请先在「设置 → 模型」中添加。`;
}

/**
 * 这一轮每一块各是什么处境。**唯一的判定处**——`run-wiring.ts` 与控制面 RPC 都读它。
 *
 * 优先级：**钉死 > 环境变量 > 用户偏好 > 缺省开**。环境变量显式拨过即锁死，
 * 因为那是部署方的决定；没拨过时缺省不算一次决定，用户说了算。两者混同的形态是
 * 「界面上点了停用，重启回来又开着」，而没有任何地方说得出为什么。
 */
export function capabilityStatesOf(input: CapabilityResolution): readonly CapabilityState[] {
  const enabled = new Set<string>();
  const states: CapabilityState[] = [];
  for (const block of CAPABILITY_BLOCKS) {
    const locked = block.envKey === undefined ? undefined : input.env[block.envKey];
    const selfEnabled = selfEnabledOf(block, locked !== undefined, input);
    const blockedBy = block.requires.find((need) => !enabled.has(need));
    const model = modelStateOf(block, input.modelBindings ?? {});
    const on = selfEnabled && blockedBy === undefined;
    if (on) {
      enabled.add(block.id);
    }
    states.push(
      Object.freeze({
        id: block.id,
        packageName: block.packageName,
        enabled: on,
        selfEnabled,
        requires: block.requires,
        ...(block.pinned === undefined ? {} : { pinned: block.pinned }),
        ...(locked === undefined || block.envKey === undefined ? {} : { lockedBy: block.envKey }),
        ...(blockedBy === undefined || !selfEnabled ? {} : { blockedBy }),
        /*
         * 模型槽**不论开关都摆出来**：用户得先看得见「这一块要一个模型」才知道去配它，
         * 而卡片上的下拉正是配它的地方。关着的块照样配得了——下一轮打开就直接生效。
         */
        ...(model.models === undefined ? {} : { models: model.models }),
        /*
         * **那句话只在这一块开着的时候才说**。关着的时候"还差一件配置"是句废话——
         * 用户先要把它打开，而那句话会和 `pinned` / `blockedBy` 挤在同一行里互相矛盾。
         */
        ...(on && model.missing && model.models !== undefined
          ? { needsConfig: needsConfigTextOf(model.models) }
          : {}),
      }),
    );
  }
  return Object.freeze(states);
}

function selfEnabledOf(
  block: CapabilityBlock,
  envSet: boolean,
  input: CapabilityResolution,
): boolean {
  if (block.pinned !== undefined) {
    return true;
  }
  if (envSet && block.envKey !== undefined) {
    return capabilityEnabled(input.env, block.envKey);
  }
  return !input.disabled.has(block.id);
}

/** 这一轮真正装上的那些。装配点要的就是这个集合。 */
export function capabilityEnabledSet(input: CapabilityResolution): ReadonlySet<string> {
  return new Set(
    capabilityStatesOf(input)
      .filter((one) => one.enabled)
      .map((one) => one.id),
  );
}

/**
 * 本轮 active 能力声明的全部模型槽。运行装配只把这些键开放给通用插件绑定资源，
 * 因此停用插件不会因为绑定仍留在用户配置里而重新获得工具。
 */
export function enabledModelBindingKeys(enabled: ReadonlySet<string>): ReadonlySet<string> {
  return new Set(
    CAPABILITY_BLOCKS.filter((block) => enabled.has(block.id)).flatMap(
      (block) => block.models?.map((model) => model.key) ?? [],
    ),
  );
}
