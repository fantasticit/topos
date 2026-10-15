/**
 * **宿主只回码与插件标识的那几种拒绝，由界面按插件目录拼成给人看的话**（design §23.15 主会话裁定 ①）：
 * 显示名取目录上的标题，解析不到用通用说法，绝不回落到插件标识。认不出的码原样交回。
 */
import { SUMMON_SESSION_HELD_CODE, summonSessionHeldNotice } from '@topos/core/protocol';

import { codeOf, messageOf } from '@/shared/lib/report-error.js';

interface TitledRow {
  readonly id: string;
  readonly capability?: { readonly title?: string | undefined } | undefined;
}

function pluginIdOf(error: unknown): string | undefined {
  const pluginId = (error as { data?: { pluginId?: unknown } } | null)?.data?.pluginId;
  return typeof pluginId === 'string' ? pluginId : undefined;
}

export function pluginErrorMessageOf(error: unknown, catalog: readonly TitledRow[]): string {
  if (codeOf(error) !== SUMMON_SESSION_HELD_CODE) {
    return messageOf(error);
  }
  const pluginId = pluginIdOf(error);
  const title = catalog.find((row) => row.id === pluginId)?.capability?.title;
  return summonSessionHeldNotice(title);
}

/** `reportTo` 的同形版本：先按插件目录翻译，再交给同一条报错通道。 */
export function reportPluginErrorTo(
  dispatch: (action: {
    readonly type: 'error';
    readonly message: string;
    readonly code?: string | undefined;
  }) => void,
  catalog: () => readonly TitledRow[],
): (error: unknown) => void {
  return (error) => {
    dispatch({
      type: 'error',
      message: pluginErrorMessageOf(error, catalog()),
      code: codeOf(error),
    });
  };
}
