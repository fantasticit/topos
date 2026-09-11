import type { AppShortcuts } from '@/features/preferences/model/index.js';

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
 * （`AppShortcuts` 的十一条）、主导航的五个去处、以及外观与设置里已经有的动作。
 * 命令面板的价值是让已有能力**找得到**，不是趁机加功能；混进新能力之后，每加一条
 * 都要重新回答"它在别处有没有入口"。
 *
 * **此刻按不动的命令留在表里**（D7）：抹掉「停止生成」会让用户以为这个产品没有这个
 * 能力，而他下一次可能正需要它。禁用加一句原因，既保住可发现性，又不会让人按下去
 * 什么都不发生。
 */
export interface CommandContext {
  readonly shortcuts: AppShortcuts;
  /** 有没有任务正在执行。决定「停止生成」按不按得动。 */
  readonly busy: boolean;
  /** 当前打开的那条任务。没有就归档不了。 */
  readonly currentSessionId?: string | undefined;
  readonly scheme: 'light' | 'dark';
}

/**
 * 主导航那五格，顺序与侧边栏一致（`PRIMARY_NAV` → `routeForNav`）。
 *
 * 这句话由 `palette-commands.test.ts` 逐条比对着守——此前它只是一句注释，侧边栏那张
 * 表改过之后这里不会有任何东西报错。「工作区」没有自己的一格，排在最前。
 */
const DESTINATIONS: readonly { readonly route: PaletteDestination; readonly label: string }[] = [
  { route: 'workspaces', label: '工作区' },
  { route: 'assistants', label: '助理' },
  { route: 'connectors', label: '插件' },
  { route: 'library', label: '我的文件' },
  { route: 'expert-skills', label: '专家与技能' },
];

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
    ...DESTINATIONS.map((one) =>
      command(`route-${one.route}`, 'navigate', `前往「${one.label}」`, {
        type: 'route',
        route: one.route,
      }),
    ),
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
      '切换右侧产物面板',
      { type: 'toggle-artifacts' },
      context.shortcuts.toggleArtifacts,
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
