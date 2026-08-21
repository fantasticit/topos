/**
 * 桌面宿主的**可选能力开关**：哪些工具面这次装、哪些不装。
 *
 * 从 `host.ts` 分出来是因为那份文件已到有效行上限，而这一块本来就自成一件事——
 * 它只认环境变量，不认宿主实例。
 */
/**
 * 可选能力的开关：**缺省全开**，显式关掉才关。
 *
 * 键名与命令行那边**刻意同名**：同一台机器上两个宿主对同一句话的理解必须一致，
 * 否则用户会遇到"命令行里关掉了，桌面上还开着"。两份常量各自定义而不共享，
 * 是因为它们分别是两个宿主自己的环境契约（`@topos/core` 不读环境变量）。
 */
export const HOST_ENV_KEYS = {
  work: 'TOPOS_WORK',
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

// ── 八个能力块 ────────────────────────────────────────────────────────────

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
   * 光开着还不够用时，**还缺的那件事**该怎么说。
   *
   * 它与 `pinned` / `lockedBy` 是三件不同的事，别混：那两个回答"这一格能不能拨"，
   * 这一个回答"拨到开了之后，能力是不是真的在"。今天只有视觉这一块需要它——它的
   * 工具由**模型档案**决定（指定了视觉档案才有 `image_describe`，指定了生图档案
   * 才有 `image_generate`），开关只管许不许用。
   *
   * **有它才有资格给这一格开关**：视觉此前被挡在这张表外，理由正是"两个开关都能
   * 让工具消失而界面说不出是哪一个"。这个字段就是那句"说得出"。
   */
  readonly needsConfig?: string | undefined;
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
    pinned: '桌面客户端的用户期待「上次说过的事这次还记得」，那是这个宿主的产品形态本身。',
  }),
  Object.freeze({
    id: 'context',
    packageName: '@topos/plugin-context',
    requires: Object.freeze([]),
    pinned:
      '溢出回读（blob_read）跟着它走，而溢出默认装上——关掉它，一次 yes 就能把上下文撑爆。' +
      '「要不要自动压缩」是单独一档，不必再来一个。',
  }),
  Object.freeze({
    id: 'artifact',
    packageName: '@topos/plugin-artifact',
    requires: Object.freeze([]),
    pinned: '产出卡片、资料库面板与 library.* 那几条 RPC 全建立在它上面。',
  }),
  Object.freeze({
    id: 'skill',
    packageName: '@topos/plugin-skill',
    requires: Object.freeze([]),
    pinned: '「安装技能」界面、skill.* 那几条 RPC 与模型手里的 Skill 说的是同一件事。',
  }),
  /*
   * **桌面外观。它该进这张表，而 `@topos/plugin-vision` 刻意不进——差别在于「今天有
   * 几个开关」。**
   *
   * 视觉的开关早就在「设置 → 模型」那一屏（指定 / 取消指定视觉档案）。再给它一格，
   * 就有了两个都能让 `image_describe` 消失的地方，而界面上没有任何一处说得出这次是
   * 哪一个在起作用——那是不该造出来的歧义。
   *
   * 外观在本轮之前**只有 `TOPOS_DESKTOP_THEME` 一个环境变量**，也就是说桌面客户端的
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
   * **视觉。这一格此前刻意不给，现在给了——原来的顾虑由 `needsConfig` 解掉。**
   *
   * 不给的理由当初写得很清楚：视觉的开关早就在「设置 → 模型」那一屏（指定 / 取消指定
   * 视觉与生图档案），再给一格就有**两个**都能让 `image_describe` 消失的地方，
   * 而界面上没有任何一处说得出这次是哪一个在起作用。
   *
   * 那个顾虑成立的前提是"界面说不出"。用户报的现象恰恰是它的反面：他在插件页上
   * **找不到生图**，也没有任何一处告诉他该去哪儿找——不给开关并没有消除歧义，
   * 只是把整块能力藏了起来。
   *
   * 现在两件事一起做：这一格照给，同时 `needsConfig` 让每一行都说得出自己缺什么。
   * 于是那两个开关在界面上**分得开**：这一格答"许不许用"，模型档案那一格答
   * "用哪个模型"，缺后者时这一行明写「已启用，但还没指定视觉/生图模型」。
   *
   * **不 `pinned`**：关掉它之后界面一点都不空——那两件工具只是从模型手里消失，
   * 用户自己在设置里照常指定档案。与 `artifact` / `skill` 那种「关掉等于把一半界面
   * 变成空的」不是一回事。
   */
  Object.freeze({
    id: 'vision',
    packageName: '@topos/plugin-vision',
    requires: Object.freeze([]),
    needsConfig: '还没指定视觉 / 生图模型：到「设置 → 模型」里给一个档案点上，工具才会出现。',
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
}

export interface CapabilityResolution {
  readonly env: Readonly<Record<string, string | undefined>>;
  /** 用户在界面上停用过的那些（落盘在 `capability-state.ts`）。 */
  readonly disabled: ReadonlySet<string>;
  /**
   * 已经配好了的那些块（今天只有 `vision`：指定过视觉或生图档案）。
   *
   * **缺省当作"都没配"**：调用方不给这份事实时，带 `needsConfig` 的块会如实说
   * "还差一件配置"。反过来（默认当作配好了）会让界面在真的没配时保持沉默，
   * 而那正是用户报的那个形态——能力看着开着，工具却不在。
   */
  readonly configured?: ReadonlySet<string> | undefined;
}

/**
 * 这一轮八块各是什么处境。**唯一的判定处**——`run-wiring.ts` 与控制面 RPC 都读它。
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
         * **只在这一块开着的时候才说**。关着的时候"还差一件配置"是句废话——用户先
         * 要把它打开，而那句话会和 `pinned` / `blockedBy` 挤在同一行里互相矛盾。
         */
        ...(block.needsConfig === undefined || !on || input.configured?.has(block.id) === true
          ? {}
          : { needsConfig: block.needsConfig }),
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
