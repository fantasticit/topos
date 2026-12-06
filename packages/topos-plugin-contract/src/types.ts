import type { PluginConnectionDeclaration } from './connection-declaration.js';
import type { PluginReadinessDeclaration } from './readiness-declaration.js';

export interface PluginProtocolVersion {
  readonly major: number;
  readonly minor: number;
}

export interface PluginRuntimeDeclaration {
  readonly entry: string;
  /** 插件请求的原生能力上限；缺省为空，不构成部署授权。 */
  readonly nativeCapabilities?: readonly ProcessCapabilityRequestV1[] | undefined;
}

export type ProcessSignalV1 = 'terminate' | 'interrupt' | 'kill';
export type ProcessCwdKindV1 = 'user-home' | 'workspace' | 'plugin-data' | 'user-selected';
export type ProcessHealthV1 = 'none' | 'process' | 'owner-probe';
export type ProcessSha256Digest = `sha256:${string}`;

export interface ProcessPermissionsV1 {
  /** 缺省拒绝交互设备；声明、发行上限与用户授权必须同时允许。 */
  readonly pty?: boolean | undefined;
  readonly args: {
    readonly fixedPrefixes: readonly (readonly string[])[];
    readonly allowTrailing: boolean;
    readonly maxCount: number;
    readonly maxBytes: number;
  };
  readonly env: {
    readonly inheritKeys: readonly string[];
    readonly literalKeys: readonly string[];
    readonly secretSlots: readonly string[];
  };
  readonly cwd: { readonly kinds: readonly ProcessCwdKindV1[] };
  readonly network: boolean;
  readonly gui: boolean;
  readonly signals: readonly ProcessSignalV1[];
  readonly readyDeadlineMs: number;
  readonly health: ProcessHealthV1;
  readonly restart: { readonly maxAttempts: number; readonly windowMs: number };
}

export type ProcessExecutableRequestV1 =
  | {
      readonly id: string;
      readonly source: 'packaged';
      readonly path: string;
      readonly sha256: ProcessSha256Digest;
      readonly permissions: ProcessPermissionsV1;
    }
  | {
      readonly id: string;
      readonly source: 'system';
      readonly commandNames: readonly string[];
      readonly userSelected?: true | undefined;
      /**
       * 授权认什么（协议 1.18 起）。缺省 `content`：认解开链接后的程序文件与内容摘要。`entry`：
       * 认授权时记下的启动入口路径，不核对文件内容，也不随插件包摘要失效，但清单声明的权限必须
       * 与授权时逐字段一致；部署上限须同样声明 `entry` 才放行。
       */
      readonly binding?: ProcessExecutableBindingV1 | undefined;
      readonly permissions: ProcessPermissionsV1;
    };

export type ProcessExecutableBindingV1 = 'content' | 'entry';

export interface ProcessCapabilityRequestV1 {
  readonly id: 'process';
  readonly version: 1;
  readonly requestId: string;
  readonly executables: readonly ProcessExecutableRequestV1[];
}

export interface PluginLegacySourceDeclaration {
  /** 插件在迁移入口中引用该来源的稳定标识。 */
  readonly id: string;
  /** 平台解释的来源定位符；插件入口拿不到任意存储句柄。 */
  readonly locator: string;
  /** 该插件声称拥有的精确选择器；空字符串表示整个已定位值。 */
  readonly selectors: readonly string[];
  /** 缺省为 true；必需来源缺失时迁移保持 pending。 */
  readonly required: boolean;
}

export interface PluginMigrationDeclaration {
  /** 与 runtime.entry 分离的受限纯迁移入口。 */
  readonly entry: string;
  readonly legacySources: readonly PluginLegacySourceDeclaration[];
  /** 迁移计划可写入的目标定位符与选择器前缀。 */
  readonly targets: readonly PluginMigrationTargetDeclaration[];
}

export interface PluginMigrationTargetDeclaration {
  readonly locator: string;
  readonly selectors: readonly string[];
}

export interface PluginDependencyDeclaration {
  readonly id: string;
  readonly range: string;
  readonly required: boolean;
}

export interface PluginCapabilityDeclaration {
  /** 跨进程能力开关使用的稳定键；与 npm 包名分离。 */
  readonly key: string;
  readonly title: string;
  readonly description: string;
  /** 宿主通用图标协议；插件只声明符号或包内资源，不向 App 注册组件。 */
  readonly icon?: Readonly<Record<string, unknown>>;
  /** 开关在当前运行立即生效，还是下一次运行重新装配时生效。 */
  readonly activation?: 'immediate' | 'next-run' | undefined;
  /** `immediate` 能力可声明停用时的具体行为；由插件拥有面向用户的解释。 */
  readonly activationDescription?: string | undefined;
  readonly defaultEnabled: boolean;
  readonly dependencies: readonly PluginDependencyDeclaration[];
  /** 运行期启用依赖，使用被依赖插件的包 id；不同于安装/加载依赖。 */
  readonly requires: readonly string[];
  readonly modelSlots: readonly unknown[];
  /** 部署方环境变量；声明后显式设置会锁定界面开关。 */
  readonly environmentKey?: string | undefined;
  /** 有值即能力不可停用，并向用户展示原因。 */
  readonly pinnedReason?: string | undefined;
}

export type PluginSurfaceSlot =
  | 'app-feedback'
  | 'route'
  | 'settings'
  | 'transcript-card'
  | 'composer-addon'
  | 'conversation-overlay'
  | 'input-request'
  | 'conversation-inspector'
  | 'conversation-tab';
/** 会话检视分区何时占位：始终占位，或只在界面自报有内容时占位。 */
export type PluginSurfaceVisibility = 'always' | 'when-active';
/** `popover`：输入框工具条上的触发钮 + 平台浮层（只对 composer-addon 槽合法，design §23.11）。 */
export type PluginSurfaceLayout = 'page' | 'workspace' | 'panel' | 'inline' | 'popover';
export type PluginSurfaceLifecycle = 'runtime' | 'management';
export type PluginSurfaceExecution = 'embedded' | 'isolated';
export type PluginSettingsPlacement = 'plugin' | 'diagnostics' | 'pane';
/**
 * 设置弹窗左栏的平台分组（U16）。**平台闭集、不含任何能力名**：插件只能选组，不能起组名；
 * 组标题由平台定。preferences 表示核心偏好，可进入一级导航；model 并入模型供应商，其他分组由插件设置目录承载。「已归档」不在其中——那一组放的是内容，不是设置。
 */
export const PLUGIN_SETTINGS_GROUPS = [
  'work-mode',
  'preferences',
  'model',
  'data-security',
  'extensions',
] as const;
export type PluginSettingsGroup = (typeof PLUGIN_SETTINGS_GROUPS)[number];

/** 插件自有的静态界面声明；实现入口始终相对插件包根。 */
export interface PluginSurfaceDeclaration {
  readonly sidebarSection?:
    import('./sidebar-section.js').PluginSidebarSectionDeclaration | undefined;
  readonly id: string;
  readonly title: string;
  readonly icon: string;
  readonly slot: PluginSurfaceSlot;
  readonly layout: PluginSurfaceLayout;
  readonly entry: string;
  /** 缺省为 isolated；同信任整页界面可声明 embedded，由宿主再次校验来源与运行时贡献。 */
  readonly execution?: PluginSurfaceExecution | undefined;
  readonly lifecycle: PluginSurfaceLifecycle;
  /** 会话观察面是否只在固定展示会话出现；其他槽不得声明。 */
  readonly conversationVisibility?: 'all' | 'pinned' | undefined;
  /** 会话应用菜单分组；只用于 conversation-overlay，缺省 other。 */
  readonly conversationMenu?: 'related' | 'other' | 'more' | undefined;
  /**
   * 会话观察面怎么打开（仅 conversation-overlay 槽，design §23.15 v2 修订·裁决 ⑦）：缺省由工作栏按钮
   * 打开；`surface` 只由本插件自己的界面经 `surface.openPanel` 打开，工作栏不出按钮。
   */
  readonly launch?: 'surface' | undefined;
  /** 设置界面进入插件详情或平台诊断区；其他槽不得声明。 */
  readonly settingsPlacement?: PluginSettingsPlacement | undefined;
  /** pane 所属的平台分组；缺省 extensions，其它放置不得声明。 */
  readonly settingsGroup?: PluginSettingsGroup | undefined;
  /** pane 设置在所属分组中的非负整数顺序；缺省排在显式声明之后。 */
  readonly settingsOrder?: number | undefined;
  /** `settingsPlacement: 'pane'` 时必填：左栏这一格与右栏表头下的一行说明；其它放置不得声明。 */
  readonly description?: string | undefined;
  /** 排序键（升序）：conversation-inspector 槽必填；conversation-tab 槽可选；route 槽声明 navPlacement 时必填。 */
  readonly order?: number | undefined;
  /** 会话检视分区何时占位；conversation-inspector 槽必填，conversation-tab 槽可选。 */
  readonly visibleWhen?: PluginSurfaceVisibility | undefined;
  /** 侧栏入口放置（闭集，仅 route 槽）：`primary` 即进一级导航，此时 `order` 必填。 */
  readonly navPlacement?: 'primary' | undefined;
  /** route 槽加入资源集合分段，与侧栏位置互相独立。 */
  readonly collectionPlacement?: 'resources' | undefined;
  /** 只限整页路由：页面自行绘制唯一页头，宿主不重复标题。 */
  readonly headingOwner?: 'surface' | undefined;
  /** route 贡献在指定设置页提供导航入口，缺席时不追加。 */
  readonly settingsEntry?: string | undefined;
  /**
   * 输入框扩展画在哪（仅 composer-addon 槽的 inline 布局，design §23.15 v2 修订·偏差 2）：`above` 输入框
   * 上方（缺省）、`top` 框内顶部一行、`bottom` 框内底部一行。
   */
  readonly composerPlacement?: PluginComposerPlacement | undefined;
  /**
   * 输入框扩展何时出现（仅 composer-addon 槽）：`always`（缺省）；`addressed` 只在这一句交给本插件时——
   * 草稿开头的收件人来自本插件的 `@` 来源，或这条会话归本插件处理；`held` 只在这条会话归本插件处理时。
   */
  readonly composerVisibility?: PluginComposerVisibility | undefined;
  /** 浮层入口放置：menu（缺省）放入添加菜单，status 在工具栏显示状态环。 */
  readonly composerTrigger?: 'status' | 'menu' | undefined;
}

export type PluginComposerPlacement = 'above' | 'top' | 'bottom' | 'action';
export type PluginComposerVisibility = 'always' | 'addressed' | 'held';

/** CLI 宿主可发现的顶层命令；处理器只在受信 Node 入口激活后注册。 */
export interface PluginCliCommandDeclaration {
  readonly id: string;
  readonly title: string;
  readonly description: string;
}

/** 多个插件界面可读取的只读目录；内容由唯一插件所有者在运行时提供。 */
export interface PluginCatalogDeclaration {
  readonly id: string;
  /** 可选的平台投影目标；多个活动插件可向同一目标贡献只读目录。 */
  readonly projectionTarget?: string | undefined;
}

/** 与能力启停无关的专家包兼容入口；只负责把旧清单翻译成当前协议。 */
export interface PluginExpertPackageMigrationDeclaration {
  readonly id: string;
  readonly entry: string;
}

/** 插件在运行时提供的专家目录；实现只能由同一 owner 的受信入口注册。 */
export interface PluginExpertDeclaration {
  readonly id: string;
}

export interface PluginToolDeclaration {
  readonly id: string;
  /**
   * 对会话工具访问开放（协议 1.16 起）：这件工具可供认领了会话的插件代会话执行方列出并调用
   * （见 `sessionToolAccess`）。默认不开放；取值只有 `true` 或缺省。
   */
  readonly sessionAccess?: true | undefined;
  readonly title?: string | undefined;
  readonly icon?: { readonly kind: 'symbol'; readonly name: string } | undefined;
  readonly presentation?:
    | {
        readonly kind: 'descriptor';
        readonly version: 1;
        readonly tone: string;
        /** 工具调用摘要规格：从入参的哪几个顶层键取一行摘要（平台纯函数计算）。 */
        readonly summary?:
          { readonly from: 'input'; readonly fields: readonly [string, ...string[]] } | undefined;
      }
    | undefined;
}

/**
 * 插件登记的一种派生会话记号（G4 / U11）。派生会话标识由 core `derivedSessionIdOf` 生成，
 * 宿主按目录把记号归到登记它的插件；两个插件登记同一个记号时两边都不认。
 */
export interface PluginDerivedSessionDeclaration {
  readonly mark: string;
  /** 该插件为每条派生会话在父会话日志里留作证事件；缺省为假。 */
  readonly attested: boolean;
}

/**
 * 插件登记的一种计量（G5）：资料页「用得最多的」那一栏里一张排行卡。平台按 (插件, 键) 计次数、
 * 按标签分组，标题原样显示为「<标题>共 N 次」。
 */
export interface PluginMetricDeclaration {
  readonly key: string;
  readonly title: string;
}

/**
 * 插件登记的一处数据落点：`scope` 只分用户 / 工作区两档，`purpose` 是一个名词短语（平台负责拼句），
 * `dataDir` 可选，只是声明。
 */
export interface PluginStorageDeclaration {
  readonly scope: 'user' | 'workspace';
  readonly purpose: string;
  readonly dataDir?: string | undefined;
}

/**
 * 插件登记的一种通用文件来源（U15，design §23.19）：命令面板、`@` 候选、会话检视与转录回放
 * 只读这一种描述。方法字段都是本插件 `declares.controls` 里的方法名；缺省的那几样即平台不摆
 * 对应入口（无缩略图退回文件行、无说明不弹浮层、无定位不摆「打开文件位置」）。
 */
export interface PluginFileSourceDeclaration {
  readonly id: string;
  readonly title: string;
  readonly list: string;
  readonly read: string;
  /** read 方法接受 original: true 并返回原文件。 */
  readonly originalDownload?: boolean | undefined;
  readonly thumbnail?: string | undefined;
  readonly explain?: string | undefined;
  readonly reveal?: string | undefined;
  /** 「在……中查看」打开的那个本插件 route 槽界面（缺省即不摆这个入口）。 */
  readonly surface?: string | undefined;
}

/**
 * 插件登记的一份输入框候选来源（design §23.22）：缺省出现在 `@` 列表，声明 trigger 后出现在 `/` 列表。`title` 是节标题，
 * `hint` 在有候选时嵌进输入框占位句；`list` 是本插件 `declares.controls` 里的方法名。平台只按被调的
 * 来源标注条目归属，不解析候选标识。
 */
export interface PluginMentionSourceDeclaration {
  readonly id: string;
  readonly title: string;
  readonly hint?: string | undefined;
  readonly list: string;
  /** 缺省由 @ 唤起；slash 来源仅出现在 / 清单。 */
  readonly trigger?: 'slash' | undefined;
  /** slash 来源插入的通用引用种类，与输入变换所认的文法相同。 */
  readonly mentionKind?: string | undefined;
  /** 斜杠候选是否排在命令等固定分区之前。 */
  readonly placement?: 'leading' | undefined;
  /** 候选图像的按需读取方法，必须属于本插件已声明的 control。 */
  readonly imageRead?: string | undefined;
}

/**
 * 插件声明的一枚品牌图标（协议 1.9 起）：插件在 `speech.speaker.product`、`@` 候选的 `product` 里发出的
 * 不透明种子 `id`，平台凭这份声明画图。`src` 是随清单分发的内嵌图像（data URI，不外联）；`darkSrc`
 * 是暗色档的另一份，缺省即两档同图。平台不解释 `id`，没有声明就画通用占位图标。
 */
export interface PluginBrandIconDeclaration {
  readonly id: string;
  readonly src: string;
  readonly darkSrc?: string | undefined;
}

/**
 * 一组可延迟加载的能力（协议 1.10 起）。`id` 是组名短词，进 `load_capability` 的入参与会话日志；
 * `title` 缺省取 `capability.title`；`prompts` 是本插件提示词目录里的节 id。
 */
export interface PluginDeferredDeclaration {
  readonly id: string;
  readonly title?: string | undefined;
  readonly summary: string;
  readonly tools: readonly string[];
  readonly prompts: readonly string[];
}

/**
 * 整会话执行引擎的权限档：只读 / 越界询问 / 执行方自带的自动审查 / 完全放行。
 * 四档是通用语义，没装任何插件也成立；某一档能否执行由声明方按自身能力收窄。
 */
export type SessionEnginePermission = 'read-only' | 'ask-outside' | 'native-auto' | 'full';

/** 一项整会话执行引擎声明（协议 1.13 起）。 */
export interface PluginSessionEngineDeclaration {
  /** 插件内唯一。 */
  readonly id: string;
  /** 引擎显示名，原样显示。 */
  readonly title: string;
  /** 本清单 `brandIcons` 里的种子。 */
  readonly brandIcon: string;
  /** 列出该引擎模型行的 control，须已在本清单 `controls` 登记。 */
  readonly models: string;
  /**
   * 交出该引擎各模型来源额度快照的 control（协议 1.14 起，可选），须已在本清单 `controls` 登记。
   * 答复 `{ quotas: PluginSourceQuotaSnapshot[] }`；不声明即这个引擎的来源不显示额度。
   */
  readonly quota?: string | undefined;
  /** 静态上限：实际每行可用的档位只能是它的子集。 */
  readonly permissionLevels: readonly SessionEnginePermission[];
}

/** 会话输入里的引擎选择：只交给声明该引擎的插件；`ref` 是该插件自有的不透明串。 */
export interface PluginSessionEngineSelection {
  readonly engineId: string;
  readonly ref: string;
  readonly permission: SessionEnginePermission;
  /**
   * 这一句的思考档位：引擎行 `capabilities.thinkingLevels` 里的一个，原样交回声明方；缺省即
   * 引擎自己的默认。平台不解释档名。
   */
  readonly thinking?: string | undefined;
}

/**
 * 会话的引擎绑定事实：「下一句交给谁」。与 `executor`（最近实际执行者）分开。
 * `owner` 由平台按投影来源补上，插件自报的一律覆盖。
 */
export interface PluginSessionEngineBinding extends PluginSessionEngineSelection {
  readonly owner: string;
  readonly label: string;
}

export interface PluginContributionDeclarations {
  readonly modelProviders?: readonly import('./model-provider-declaration.js').ModelProviderDeclaration[];
  readonly tools: readonly PluginToolDeclaration[];
  readonly prompts: readonly unknown[];
  readonly controls: readonly string[];
  /**
   * 只供其它插件经 `peers.call` 调用的 control（`controls` 的子集）。平台对界面与宿主外部经
   * `plugin.call` 的直接调用一律拒绝；插件间调用照常。缺省即全部 control 两条路都开放。
   */
  readonly peerOnlyControls?: readonly string[] | undefined;
  readonly topics?: readonly string[] | undefined;
  readonly surfaces: readonly PluginSurfaceDeclaration[];
  readonly appActions: readonly unknown[];
  readonly catalogs?: readonly PluginCatalogDeclaration[] | undefined;
  readonly cliCommands?: readonly PluginCliCommandDeclaration[] | undefined;
  readonly diagnostics?: readonly unknown[] | undefined;
  readonly events: readonly unknown[];
  readonly interceptors: readonly unknown[];
  readonly inputTransforms?: readonly unknown[] | undefined;
  readonly runs?: readonly unknown[] | undefined;
  readonly lifecycles?: readonly unknown[] | undefined;
  readonly experts?: readonly PluginExpertDeclaration[] | undefined;
  readonly expertPackageMigrations?: readonly PluginExpertPackageMigrationDeclaration[] | undefined;
  readonly expertPackageProjections?: readonly unknown[] | undefined;
  readonly sessionProjections?: readonly unknown[] | undefined;
  readonly sessionPolicies?: readonly unknown[] | undefined;
  readonly derivedSessions?: readonly PluginDerivedSessionDeclaration[] | undefined;
  readonly metrics?: readonly PluginMetricDeclaration[] | undefined;
  /** 数据落点（协议 1.8 起）：汇总进受保护目录的拒绝回执。 */
  readonly storage?: readonly PluginStorageDeclaration[] | undefined;
  /** 内部词（协议 1.8 起）：汇总进人设里「不要端给用户的内部结构」。 */
  readonly internalTerms?: readonly string[] | undefined;
  readonly fileSources?: readonly PluginFileSourceDeclaration[] | undefined;
  /** 预览提供方，由组合根按当前插件代接入通用预览接缝。 */
  readonly previewProviders?: readonly { readonly id: string }[] | undefined;
  /** 通用 `@` 候选来源（design §23.22）：与文件来源并存、互不读对方。 */
  readonly mentionSources?: readonly PluginMentionSourceDeclaration[] | undefined;
  /** 品牌图标（协议 1.9 起）：插件发出的不透明产品种子对应的图，平台通用渲染。 */
  readonly brandIcons?: readonly PluginBrandIconDeclaration[] | undefined;
  /** 延迟加载组（协议 1.10 起）：平时只进一行索引，模型按需展开后组内工具与节才送达。 */
  readonly deferred?: readonly PluginDeferredDeclaration[] | undefined;
  /** 插件自报就绪状态（`topos-plugin-readiness-status`）：宿主列插件时替它调这个 control。 */
  readonly readiness?: PluginReadinessDeclaration | undefined;
  /** 会话输入认领（U19）：在主模型之前问一句输入归不归本插件；平台保证至多一个认领者。 */
  readonly sessionInputs?: readonly unknown[] | undefined;
  /**
   * 会话上下文贡献（协议 1.15 起）：点名执行方的一句交出去之前，本插件为它提供一份上下文；
   * 平台限时限量收齐，只交给被点名的执行方。
   */
  readonly sessionContexts?: readonly unknown[] | undefined;
  /**
   * 会话工具访问（协议 1.16 起）：本插件认领一条会话后，要代这条会话的执行方列出并调用
   * 会话里其他已启用插件贡献的工具。调用经平台中转，走平台自己的分发与审批；没有这条声明，
   * 平台不签发该端口。取值只有 `true` 或缺省。
   */
  readonly sessionToolAccess?: true | undefined;
  /**
   * 运行期工具对会话工具访问开放（协议 1.19 起）：本插件的运行附件在运行期装配的工具（名字随
   * 运行而定，无法逐件写进 `tools[].sessionAccess`）可供认领了会话的插件代会话执行方列出并调用。
   * 平台只认附件自己的工具扩展产出的工具，别处来的工具不因这条声明开放。默认不开放；取值只有
   * `true` 或缺省。
   */
  readonly runToolSessionAccess?: true | undefined;
  /**
   * 工具审批规则访问（协议 1.17 起）：本插件要列出并撤销由自己清单所声明工具的审批卡产生的
   * 审批规则（工作区、用户级与任务范围）。没有这条声明，平台不签发该端口。取值只有 `true` 或缺省。
   */
  readonly toolApprovalAccess?: true | undefined;
  /**
   * 整会话执行引擎（协议 1.13 起）：本插件能接手整条会话的执行方，模型行由 `models` control 列出。
   * 平台只校验结构与清单内引用，不认识任何具体引擎。
   */
  readonly sessionEngines?: readonly PluginSessionEngineDeclaration[] | undefined;
  /**
   * 召唤目录（G4，硬切 C6-3）：本插件列出并解释一批可召唤的条目，召唤引用的 `provider` 即本插件 id。
   * 插件不在运行时这些条目召唤不了；平台不解析条目标识。
   */
  readonly summonProviders?: readonly unknown[] | undefined;
  readonly backgroundServices: readonly unknown[];
  readonly providedSlots: readonly unknown[];
  /** owner 自有数据的保留说明、缓存计量和安全维护。 */
  readonly storageMaintenance?: readonly { readonly id: string }[] | undefined;
  readonly consumedSlots: readonly unknown[];
}

/** 插件可投影的闭合会话展示字段；平台负责合并、传输与呈现，不解释插件领域。 */
export interface PluginSessionIdentity {
  readonly messageAction?:
    | {
        readonly pluginId: string;
        readonly method: string;
        readonly title: string;
        readonly input: Readonly<Record<string, unknown>>;
      }
    | undefined;
  readonly name: string;
  readonly avatar?: string | undefined;
  readonly settings?:
    | {
        readonly pluginId: string;
        readonly surfaceId: string;
        readonly title: string;
        readonly input: Readonly<Record<string, unknown>>;
      }
    | undefined;
}

/**
 * 会话的执行者身份：`name` 原样显示；`brand` 是品牌图标种子（与发言者的 `product` 同义），
 * 图由贡献方在清单的 `brandIcons` 里声明，平台只按种子取图，不认识任何具体取值。
 */
export interface PluginSessionExecutor {
  readonly name: string;
  readonly brand?: string | undefined;
}

export interface PluginSessionPresentation {
  /** 与 hidden: true、reusable: false 同时存在时声明为贡献方维护的持续会话，不参与普通任务归档。 */
  readonly identity?: PluginSessionIdentity | undefined;
  readonly title?: string | undefined;
  readonly icon?: string | undefined;
  /** 实际执行者的图像；与会话来源分开，避免两个贡献方争用来源字段。 */
  readonly executorIcon?: string | undefined;
  /**
   * 实际执行这条会话的那一位（协议 v2.7）。与 `identity` 分开：两者可以由不同贡献方提供；
   * 平台在它存在时以它作会话头身份。
   */
  readonly executor?: PluginSessionExecutor | undefined;
  /** 这条会话按模型行绑定到的整会话执行引擎（协议 v2.8）；只有模型优先绑定的会话才有。 */
  readonly engineBinding?: PluginSessionEngineBinding | undefined;
  readonly pinned?: boolean | undefined;
  readonly notifyNeedsInput?: boolean | undefined;
  /**
   * 这条会话不进会话列表（U20）。只收字面量 `true`：「不隐藏」就是不写，平台不接受
   * `false` 这种需要与另一个提供方比大小的取值。
   */
  readonly hidden?: true | undefined;
  /**
   * 这条会话不能被当成空白会话复用（U20）。只收字面量 `false`：缺省即可复用。
   */
  readonly reusable?: false | undefined;
}

export interface ToposPluginManifest {
  readonly network?: { readonly hosts: readonly string[] } | undefined;
  readonly connection?: PluginConnectionDeclaration;
  readonly id: string;
  readonly version: string;
  readonly protocol: PluginProtocolVersion;
  readonly runtime: PluginRuntimeDeclaration;
  readonly migration?: PluginMigrationDeclaration | undefined;
  readonly capability: PluginCapabilityDeclaration;
  readonly declares: PluginContributionDeclarations;
  readonly annotations?: Readonly<Record<string, unknown>>;
  readonly extensions?: Readonly<{ metadata?: Readonly<Record<string, unknown>> }>;
}

export const PLUGIN_STATES = [
  'discovered',
  'approval-required',
  'disabled',
  'activating',
  'active',
  'incompatible',
  'migration-pending',
  'unavailable',
  'degraded',
  'failed',
  'draining',
  'disabled-with-leaks',
] as const;
export type PluginState = (typeof PLUGIN_STATES)[number];

export type PluginProtocolNegotiation =
  | {
      readonly compatible: true;
      readonly supported: PluginProtocolVersion;
      readonly requested: PluginProtocolVersion;
    }
  | {
      readonly compatible: false;
      readonly code: 'PLUGIN_PROTOCOL_MAJOR_UNSUPPORTED';
      readonly supported: PluginProtocolVersion;
      readonly requested: PluginProtocolVersion;
    };

export function negotiatePluginProtocol(
  requested: PluginProtocolVersion,
  supported: PluginProtocolVersion,
): PluginProtocolNegotiation {
  if (requested.major !== supported.major) {
    return Object.freeze({
      compatible: false,
      code: 'PLUGIN_PROTOCOL_MAJOR_UNSUPPORTED',
      supported,
      requested,
    });
  }
  return Object.freeze({ compatible: true, supported, requested });
}

/**
 * 平台自有一级入口在侧栏 `order` 数轴上占的位置（「插件」入口夹在 0 与 100 之间）。
 * 清单声明 `navPlacement: 'primary'` 时 `order` 不得取这里的值；桌面界面的
 * `PRIMARY_NAV_ORDER` 引用同一常量，两侧不会各记一份。
 */
export const PLATFORM_CATALOG_NAV_ORDER = 50;
export const RESERVED_PRIMARY_NAV_ORDERS: readonly number[] = Object.freeze([
  PLATFORM_CATALOG_NAV_ORDER,
]);

export class PluginManifestError extends Error {
  readonly code = 'PLUGIN_MANIFEST_INVALID';
  /** 更细的稳定原因码，仅部分拒收带；缺省时只有 `code`。 */
  readonly reason: string | undefined;

  constructor(message: string, options?: { readonly cause?: unknown; readonly reason?: string }) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.reason = options?.reason;
    this.name = 'PluginManifestError';
  }
}
