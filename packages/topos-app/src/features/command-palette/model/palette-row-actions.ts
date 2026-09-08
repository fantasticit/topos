import type { PaletteItem } from './palette-types.js';

/**
 * 一行按下 `→` 之后摊开的那张小表。
 *
 * **回车永远是"打开"**（design.md D3），归档、切换工作区这些不常用又不该误触的动作收在
 * 这里。动作表**按行的类型给**：任务、文件、工作区各有各的一组，同一个键，不同的表。
 * 命令没有第二个动作——回车就是它的全部，摆一张只有一条的表是噪声。
 *
 * **每一条都得真的与"打开"不同。** 这里曾经摆过一条「在侧边栏中定位」，它落到的
 * dispatch 与「打开任务」逐字相同——两条名字不同、行为一样的动作，用户按哪条都一样，
 * 而这件事没有任何用例发现得了（那些用例只断言 action 的 `type`）。
 */
export function rowActions(
  item: PaletteItem,
  /** 此刻打开着哪个工作区。**"切换到它所在的工作区"只对别处的任务才成立。** */
  workspaceId?: string | undefined,
): readonly PaletteItem[] {
  if (item.kind === 'task') {
    const sessionId = sessionIdOf(item);
    const elsewhere = item.workspaceId !== undefined && item.workspaceId !== workspaceId;
    return [
      action(item, 'open', '打开任务', item.action),
      ...(elsewhere
        ? [
            action(item, 'workspace', '切换到它所在的工作区', {
              type: 'select-workspace',
              workspaceId: item.workspaceId as string,
            }),
          ]
        : []),
      {
        ...action(item, 'archive', '归档任务', { type: 'archive-session', sessionId }),
        danger: true,
      },
    ];
  }
  if (item.kind === 'file' && item.action.type === 'open-file') {
    const reveal = action(item, 'reveal', '在文件管理器中显示', {
      type: 'reveal-file',
      fileId: item.action.fileId,
      ...(item.workspaceId === undefined ? {} : { workspaceId: item.workspaceId }),
    });
    /*
     * **别处的文件不给「打开预览」。**
     *
     * 取内容那条路（`library.retrieve`）走的是**当前**工作区；对别处的文件它只会答
     * 「查不到」，而那条调用没有出口把这句话说给用户听——按下去屏幕上什么都不发生。
     * 摆一条静默失败的动作比不摆更糟（`paletteExtras` 里同一条理由）。
     */
    return item.workspaceId === undefined || item.workspaceId === workspaceId
      ? [action(item, 'open', '打开预览', item.action), reveal]
      : [reveal];
  }
  if (item.kind === 'workspace' && item.action.type === 'select-workspace') {
    return [
      action(item, 'open', '切换到这个工作区', item.action),
      action(item, 'reveal', '在文件管理器中打开', {
        type: 'reveal-workspace',
        workspaceId: item.action.workspaceId,
      }),
    ];
  }
  return [];
}

function sessionIdOf(item: PaletteItem): string {
  return item.action.type === 'open-session' ? item.action.sessionId : '';
}

function action(
  owner: PaletteItem,
  id: string,
  title: string,
  next: PaletteItem['action'],
): PaletteItem {
  return { id: `${owner.id}/${id}`, kind: owner.kind, title, action: next };
}
