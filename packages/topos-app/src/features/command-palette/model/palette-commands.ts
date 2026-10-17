import type { AppShortcuts } from '@/features/preferences/model/index.js';
import { splitAtOrder } from '@/shared/lib/nav-order.js';

import type {
  CommandSection,
  PaletteAction,
  PaletteDestination,
  PaletteItem,
} from './palette-types.js';

/**
 * 命令面板里那张命令表。
 *
 * **这里一条新能力都不造**（design.md D6）：三段拼起来——应用快捷键表
 * （`AppShortcuts` 的十一条）、主导航的三个去处、以及外观与设置里已经有的动作。
 * 命令面板的价值是让已有能力**找得到**，不是趁机加功能；混进新能力之后，每加一条
 * 都要重新回答"它在别处有没有入口"。
 *
 * **此刻按不动的命令留在表里**（D7）：抹掉「停止生成」会让用户以为这个产品没有这个
 * 能力，而他下一次可能正需要它。禁用加一句原因，既保住可发现性，又不会让人按下去
 * 什么都不发生。
 */
export interface PaletteRouteEntry {
  readonly id: string;
  readonly title: string;
  readonly icon?: string | undefined;
  /** 与平台入口共用的 order 数轴；缺省当 0。 */
  readonly order?: number | undefined;
}

export interface CommandContext {
  readonly shortcuts: AppShortcuts;
  /** 有没有任务正在执行。决定「停止生成」按不按得动。 */
  readonly busy: boolean;
  /** 当前打开的那条任务。没有就归档不了。 */
  readonly currentSessionId?: string | undefined;
  readonly scheme: 'light' | 'dark';
  /** 插件声明进侧栏一级的界面（顺序同侧栏）：「前往」组排在「工作区」与「插件」之间。 */
  readonly primaryRoutes?: readonly PaletteRouteEntry[] | undefined;
  /** 平台「插件」入口在同一根 order 数轴上的位置；不给即排在所有插件入口之后。 */
  readonly pluginsOrder?: number | undefined;
}

/**
 * 主导航那几格，顺序**必须**与侧边栏那张表（`PRIMARY_NAV`）一致。
 *
 * **这里是手写的一份，不是从那张表推导出来的**——不是偷懒：`features/` 不许反向依赖
 * `app/`，引过去会被 `module-boundaries` 当场判死（我试过，红在
 * 「feature 反向依赖 app」）。所以这一份与那一份的一致性**只能靠用例守**，
 * 而 `palette-commands.test.ts` 那条正是这么写的：它从 `PRIMARY_NAV` 推出期望值逐条比。
 *
 * 也就是说：改侧边栏顺序时这里不会自动跟上，**但一定会红**。那条注释此前只说了
 * 「顺序与侧边栏一致」，没说这件事由谁保证——补在这儿。
 *
 * 「工作区」没有自己的一格，排在最前。
 */
const DESTINATIONS: readonly { readonly route: PaletteDestination; readonly label: string }[] = [
  { route: 'workspaces', label: '工作区' },
  { route: 'plugins', label: '插件' },
];
interface Destination {
  readonly route: PaletteDestination;
  readonly label: string;
  readonly pluginIcon?: string;
}

function destinationsOf(context: CommandContext): readonly Destination[] {
  const toDestination = (one: PaletteRouteEntry): Destination => ({
    route: one.id,
    label: one.title,
    ...(one.icon === undefined ? {} : { pluginIcon: one.icon }),
  });
  const { before, after } = splitAtOrder(
    context.primaryRoutes ?? [],
    context.pluginsOrder ?? Number.POSITIVE_INFINITY,
  );
  return [
    DESTINATIONS[0],
    ...before.map(toDestination),
    ...DESTINATIONS.slice(1),
    ...after.map(toDestination),
  ].flatMap((one) => (one === undefined ? [] : [one]));
}

export function paletteCommands(context: CommandContext): readonly PaletteItem[] {
  const session = context.currentSessionId;
  return [
    command('new-task', 'task', '开始新任务', { type: 'new-task' }, context.shortcuts.newTask),
    {
      ...command(
        'stop-generation',
        'task',
        '停止生成',
        { type: 'stop-generation' },
        context.shortcuts.stopGeneration,
      ),
      ...(context.busy ? {} : { disabledReason: '当前没有正在执行的任务' }),
    },
    command(
      'previous-task',
      'task',
      '切换到上一个任务',
      { type: 'previous-task' },
      context.shortcuts.previousTask,
    ),
    command(
      'next-task',
      'task',
      '切换到下一个任务',
      { type: 'next-task' },
      context.shortcuts.nextTask,
    ),
    {
      ...command(
        'archive',
        'task',
        '归档当前任务',
        session === undefined ? { type: 'noop' } : { type: 'archive-session', sessionId: session },
      ),
      danger: true,
      subtitle: '执行前需要确认',
      ...(session === undefined ? { disabledReason: '当前没有打开任何任务' } : {}),
    },
    ...destinationsOf(context).map((one) => ({
      ...command(`route-${one.route}`, 'navigate', `前往「${one.label}」`, {
        type: 'route',
        route: one.route,
      }),
      ...('pluginIcon' in one && one.pluginIcon !== undefined
        ? { pluginIcon: one.pluginIcon }
        : {}),
    })),
    command(
      'toggle-sidebar',
      'interface',
      '收起或展开侧边栏',
      { type: 'toggle-sidebar' },
      context.shortcuts.toggleSidebar,
    ),
    command(
      'toggle-artifacts',
      'interface',
      '切换右侧会话文件面板',
      { type: 'toggle-artifacts' },
      context.shortcuts.toggleSessionFiles,
    ),
    {
      ...command('toggle-scheme', 'interface', '切换深色外观', { type: 'toggle-scheme' }),
      subtitle: context.scheme === 'dark' ? '当前：深色' : '当前：浅色',
    },
    command(
      'focus-composer',
      'interface',
      '聚焦输入框',
      { type: 'focus-composer' },
      context.shortcuts.focusComposer,
    ),
    command(
      'toggle-fullscreen',
      'interface',
      '进入或退出全屏',
      { type: 'toggle-fullscreen' },
      context.shortcuts.toggleFullscreen,
    ),
    command(
      'open-settings',
      'interface',
      '打开设置',
      { type: 'open-settings' },
      context.shortcuts.openSettings,
    ),
  ];
}

/**
 * `none` 与缺省都不显示键位，但命令本身留下。
 *
 * 用户把某条键位清成"不启用"表达的是"别占我的键"，不是"把这个功能拿走"——面板恰恰是
 * 这种情况下唯一还够得着它的地方。
 */
function command(
  id: string,
  section: CommandSection,
  title: string,
  action: PaletteAction,
  binding?: string,
): PaletteItem {
  return {
    id: `command:${id}`,
    kind: 'command',
    section,
    title,
    action,
    ...(binding === undefined || binding === 'none' ? {} : { binding }),
  };
}
