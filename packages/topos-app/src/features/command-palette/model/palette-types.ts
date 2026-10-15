import type { UiSession } from '@/features/conversation/model/index.js';

/**
 * 命令面板的**范围筛选**。`all` 是缺省那一档；其余四档与结果分组一一对应。
 *
 * 与「命令」那一档同义的还有一条键盘入口（输入框首位打一个 `>`），两者写同一个值——
 * 两条入口两份状态的话，用户点了芯片再打 `>` 会得到两种筛选叠在一起的结果。
 */
export type PaletteScope = 'all' | 'task' | 'command' | 'file' | 'workspace';

/**
 * 「前往」命令的五个去处。**这里自己写一遍字面量，不从 `app/routing/nav.ts` 引 `MainRoute`**
 * ——功能模块不许反向依赖 `app/`（`module-boundaries` 那道闸）。组合根收到这个值时
 * 直接当路由用，两边对不上会在装配处当场断在类型上。
 */
/** 平台自有的两个去处，再加插件声明进一级的 route 槽界面（取其路由标识）。 */
export type PaletteDestination = 'workspaces' | 'plugins' | (string & {});

/** 一行结果属于哪一类。`extra` 是吸底那一组（扩大搜索），它不参与范围筛选。 */
export type PaletteKind = 'task' | 'command' | 'file' | 'workspace' | 'extra';

/**
 * 回车之后要发生的事。**面板自己不做任何一件**——它只把这个值交出去，由组合根翻译成
 * 既有的 dispatch 或宿主调用。
 *
 * 做成判别联合而不是回调，是为了让整个结果模型是纯数据：一组 `PaletteItem` 可以在
 * 没有 React、没有宿主的用例里逐条断言，而回调只能断言"被调用了"。
 */
export type PaletteAction =
  /** 按不动的那一行也要有一个动作值：回车什么都不做，而不是去做别的事。 */
  | { readonly type: 'noop' }
  | { readonly type: 'new-task' }
  | { readonly type: 'new-task-with'; readonly text: string }
  | { readonly type: 'open-session'; readonly sessionId: string }
  | { readonly type: 'select-workspace'; readonly workspaceId: string }
  /*
   * **`open-file` 不带出处是有意的。** 接线层拿 `fileId` 在那份行清单里找回**整行**
   * （`WorkspacePalette` 的 open-file 分支），出处与 owner 跟着行走。再在动作上抄一份，就成了一个
   * 只有测试在读的字段。定位那一条不同——它只交出 id，出处必须自己带。
   */
  | { readonly type: 'open-file'; readonly fileId: string }
  | {
      readonly type: 'reveal-file';
      readonly fileId: string;
      /** 它在哪个工作区。**别处的文件必须带上**，否则宿主拿当前工作区去查，查不到。 */
      readonly workspaceId?: string | undefined;
    }
  | { readonly type: 'route'; readonly route: PaletteDestination }
  | { readonly type: 'open-settings' }
  | { readonly type: 'toggle-sidebar' }
  | { readonly type: 'toggle-artifacts' }
  | { readonly type: 'focus-composer' }
  | { readonly type: 'stop-generation' }
  | { readonly type: 'previous-task' }
  | { readonly type: 'next-task' }
  | { readonly type: 'toggle-fullscreen' }
  | { readonly type: 'toggle-scheme' }
  | { readonly type: 'archive-session'; readonly sessionId: string }
  | { readonly type: 'expand-scope' }
  | { readonly type: 'set-scope'; readonly scope: PaletteScope }
  | { readonly type: 'reveal-workspace'; readonly workspaceId: string };

export interface PaletteItem {
  readonly id: string;
  readonly kind: PaletteKind;
  readonly title: string;
  /** 次要说明。窄窗口第一个被隐藏的就是它（UX-07）。 */
  readonly subtitle?: string | undefined;
  /** 右侧那一格：时间、所属工作区、条数。 */
  readonly meta?: string | undefined;
  /** 这一行对应的时刻（epoch 毫秒）。**格式化归渲染层**，模型层不产生给人看的时间串。 */
  readonly at?: number | undefined;
  /**
   * 这一行属于哪个工作区。**行内动作要靠它**——"切换到它所在的工作区"这条在不知道
   * 归属时不该摆出来（摆一条按下去不知道去哪儿的动作比没有更糟）。
   */
  readonly workspaceId?: string | undefined;
  /** 当前绑定，`AppShortcutBinding` 原样传给渲染层去转人话。`none` 与缺省都不显示。 */
  readonly binding?: string | undefined;
  /** 任务状态。**空闲不在这里**：一屏任务大多数都空闲，给它一个徽标等于给所有行加噪声。 */
  readonly phase?: Exclude<UiSession['phase'], 'idle'> | undefined;
  /**
   * 命令在「命令」范围里的子分组（UX-03）。只有命令用得上：全部结果那一档里命令
   * 挤在一组，条数不多；单看命令时十几条平铺没有层次。
   */
  readonly section?: CommandSection | undefined;
  /**
   * 此刻按不动的理由。**有值即禁用**，且这句话要显示出来——抹掉一条命令会让用户
   * 以为产品没有这个能力（design.md D7）。
   */
  readonly disabledReason?: string | undefined;
  /** 破坏性动作：告警色，且回车之后先进确认（design.md D9）。 */
  readonly danger?: boolean | undefined;
  readonly action: PaletteAction;
  /** 插件声明进一级的去处：manifest 给的语义图标名（平台按同一张图标表映射）。 */
  readonly pluginIcon?: string | undefined;
}

/** 命令的三个子分组，顺序即显示顺序。 */
export type CommandSection = 'task' | 'navigate' | 'interface';

export interface PaletteGroup {
  readonly id: string;
  readonly title: string;
  readonly hint?: string | undefined;
  readonly items: readonly PaletteItem[];
}
