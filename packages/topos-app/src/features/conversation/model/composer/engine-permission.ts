/**
 * **整会话执行引擎的权限档：摆哪几档、禁哪几档、提交时带哪一档。**
 *
 * 只在这一句选中了某个插件贡献的引擎行（`ComposerAddress.engine`）时生效；主模型那一路的
 * 三档沙箱（`SandboxChoice`）与这里无关，一处不变。四档是平台通用词（契约在
 * `@topos/plugin-contract` 的 `SESSION_ENGINE_PERMISSIONS`），没装任何插件时也成立。
 *
 * 判据只有一份，菜单与提交都从这里取：菜单禁用的档不会成为提交档位，提交档位也不会是
 * 菜单里摆不出来的档。
 */
import { SESSION_ENGINE_PERMISSIONS, type SessionEnginePermission } from '@topos/plugin-contract';
import type { ComposerPayload } from '@/shared/lib/slash.js';

/** 缺省档：越界询问。 */
export const ENGINE_PERMISSION_DEFAULT: SessionEnginePermission = 'ask-outside';

/** 唯一不受约束的那一档：选中要再点一次头（沿用三档菜单的二次确认）。 */
export const ENGINE_PERMISSION_UNRESTRICTED: SessionEnginePermission = 'full';

export interface EnginePermissionRow {
  readonly level: SessionEnginePermission;
  readonly disabled: boolean;
}

/**
 * 菜单里的四行。**行上没声明档位时四档都可选**：档位表随引擎行一起来，拿不到行（例如列表
 * 还没回来）时不在界面上猜，交给宿主按行校验（不在行的档位内即拒，不降级、不升级）。
 */
export function enginePermissionRows(
  levels: readonly SessionEnginePermission[] | undefined,
): readonly EnginePermissionRow[] {
  return SESSION_ENGINE_PERMISSIONS.map((level) => ({
    level,
    disabled: levels !== undefined && !levels.includes(level),
  }));
}

function allowed(
  level: SessionEnginePermission,
  levels: readonly SessionEnginePermission[] | undefined,
): boolean {
  return levels === undefined || levels.includes(level);
}

/**
 * 提交时实际带的档。
 *
 * 顺序：用户选过且该行支持 → 缺省档 → 最低的受限档。**绝不自动落到「完全放行」**：那一档
 * 只能由用户在菜单里显式确认得来；一行只支持它时返回 `undefined`，由用户自己去选。
 */
export function effectiveEnginePermission(
  chosen: SessionEnginePermission | undefined,
  levels: readonly SessionEnginePermission[] | undefined,
): SessionEnginePermission | undefined {
  if (chosen !== undefined && allowed(chosen, levels)) {
    return chosen;
  }
  if (allowed(ENGINE_PERMISSION_DEFAULT, levels)) {
    return ENGINE_PERMISSION_DEFAULT;
  }
  return SESSION_ENGINE_PERMISSIONS.find(
    (level) => level !== ENGINE_PERMISSION_UNRESTRICTED && allowed(level, levels),
  );
}

/** 提交那一下：有引擎档位才带 `permission`，否则请求里没有这一格。 */
export function withEnginePermission(
  payload: ComposerPayload,
  choice: { readonly value: SessionEnginePermission | undefined } | undefined,
): ComposerPayload {
  const permission = choice?.value;
  return permission === undefined ? payload : { ...payload, permission };
}

/** 浮层与视口两侧留出的边距。 */
const EDGE = 16;

/**
 * 菜单横向要挪多少才不越出视口（负数为左移）。
 *
 * 面板贴着触发器左缘向上开；窄窗下触发器靠右时，面板右缘会越出视口。先保证右缘在视口内，
 * 再保证左缘不越过左边距——两者冲突（面板比视口还宽）时让左缘优先，可读的起点比末尾要紧。
 */
export function horizontalShiftOf(
  panel: { readonly left: number; readonly width: number },
  viewportWidth: number,
): number {
  const overflow = panel.left + panel.width - (viewportWidth - EDGE);
  const shift = overflow > 0 ? -overflow : 0;
  return Math.max(shift, EDGE - panel.left);
}
