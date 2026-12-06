/**
 * **这一句选中了引擎时，权限菜单与提交共用的那一份档位状态。**
 *
 * 由输入坞按「这一句交给的引擎」（`ComposerAddress.engine`）算出来、经上下文交给底栏：底栏据
 * 它决定摆四档引擎菜单还是原来的三档沙箱菜单；提交时同一份值成为 `permission`。两处读同一个
 * 值，菜单上看到的档就是发出去的档。
 *
 * 没有引擎选择时为 `undefined`——底栏照旧，提交不带这一格。
 */
import { createContext, createElement, useContext, useMemo, useState, type ReactNode } from 'react';
import type { SessionEnginePermission } from '@topos/plugin-contract';

import {
  readEnginePermission,
  writeEnginePermission,
} from '@/features/conversation/application/engine-permission-memory.js';
import { effectiveEnginePermission } from '@/features/conversation/model/composer/engine-permission.js';
import {
  ComposerAddressContext,
  type ComposerAddress,
  type ComposerEngineFact,
} from './composer-address.js';

export interface EngineComposerPermission {
  /** 提交时实际带的档；该行一档受限档都没有时为空，须由用户自己选。 */
  readonly value: SessionEnginePermission | undefined;
  /** 这一行可用的档；缺省即未知（不禁用任何一档，交给宿主校验）。 */
  readonly levels: readonly SessionEnginePermission[] | undefined;
  readonly onChange: (level: SessionEnginePermission) => void;
}

export const ComposerEnginePermissionContext = createContext<EngineComposerPermission | undefined>(
  undefined,
);

export function useComposerEnginePermission(): EngineComposerPermission | undefined {
  return useContext(ComposerEnginePermissionContext);
}

/** 输入坞的两份上下文一起给：「这一句交给谁」与随它而来的引擎档位。 */
export function ComposerAddressScope(props: {
  readonly address: ComposerAddress;
  readonly enginePermission: EngineComposerPermission | undefined;
  readonly children: ReactNode;
}) {
  return createElement(
    ComposerAddressContext.Provider,
    { value: props.address },
    createElement(
      ComposerEnginePermissionContext.Provider,
      { value: props.enginePermission },
      props.children,
    ),
  );
}

/**
 * 用户在这一作用域（工作区 × 会话）里选过的档。**换作用域即作废**：新会话依次取会话绑定记下
 * 的那一档、引擎行声明的新任务默认档（用户在贡献方设置里明确定过的，含经确认的「完全放行」）、
 * 这款引擎上次主动选的受限档（本机记住，「完全放行」不记）、缺省档，
 * 不把上一条会话里举过的「完全放行」带过来。
 */
export function useEngineComposerPermission(
  scope: number,
  engine: ComposerEngineFact | undefined,
): EngineComposerPermission | undefined {
  const [picked, setPicked] = useState<{ scope: number; level: SessionEnginePermission }>();
  const owner = engine?.owner;
  const engineId = engine?.engineId;
  // 只在换引擎或换作用域时读一次本机存储，不每次渲染都读。
  const remembered = useMemo(
    () =>
      owner === undefined || engineId === undefined
        ? undefined
        : readEnginePermission(owner, engineId),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 换作用域即重读：上一作用域里刚写下的档要在新作用域带入。
    [owner, engineId, scope],
  );
  const chosen =
    picked?.scope === scope
      ? picked.level
      : (engine?.permission ?? engine?.defaultPermission ?? remembered);
  const levels = engine?.permissionLevels;
  const value = effectiveEnginePermission(chosen, levels);
  return useMemo(
    () =>
      engine === undefined
        ? undefined
        : {
            value,
            levels,
            onChange: (level) => {
              setPicked({ scope, level });
              writeEnginePermission(engine.owner, engine.engineId, level);
            },
          },
    [engine, value, levels, scope],
  );
}
