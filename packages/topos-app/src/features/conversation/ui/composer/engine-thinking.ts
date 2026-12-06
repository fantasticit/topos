/**
 * **选中引擎行时的思考档位（U12）。**
 *
 * 档名由引擎自报（`ComposerEngineFact.thinkingLevels`），原样显示，平台不解释；「默认」即不带，
 * 交引擎自己的默认。换作用域（工作区 × 会话）或换行即回到「默认」，引擎不再报某档时同样回落。
 */
import { useState } from 'react';
import type { ModelSelection } from '@topos/ui/features/models/model/model-selection.js';

import type { ComposerEngineFact } from './composer-address.js';
import type { ThinkingChoice } from './ComposerThinking.js';

export interface EngineThinking {
  readonly choices: readonly ThinkingChoice[];
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}

const keyOf = (engine: ComposerEngineFact): string =>
  JSON.stringify([engine.owner, engine.engineId, engine.ref]);

export function useEngineThinking(
  scope: number,
  engine: ComposerEngineFact | undefined,
): EngineThinking | undefined {
  const [picked, setPicked] = useState<{ scope: number; key: string; value: string }>();
  const levels = engine?.thinkingLevels;
  if (engine === undefined || levels === undefined || levels.length === 0) {
    return undefined;
  }
  const key = keyOf(engine);
  const value =
    picked?.scope === scope && picked.key === key && levels.includes(picked.value)
      ? picked.value
      : undefined;
  return {
    choices: [
      { value: undefined, label: '默认' },
      ...levels.map((level) => ({ value: level, label: level })),
    ],
    value,
    onChange: (next) => {
      setPicked(next === undefined ? undefined : { scope, key, value: next });
    },
  };
}

/** 提交那一下的模型选择：主模型带档位（`thinkingValue`），引擎行带引擎档名（`thinking`）。 */
export function submittedSelection(
  selected: ModelSelection | undefined,
  thinkingValue: string | undefined,
  engineThinking: EngineThinking | undefined,
): ModelSelection | undefined {
  if (selected?.kind === 'profile' && thinkingValue !== undefined) {
    return { ...selected, thinkingValue };
  }
  if (selected?.kind === 'engine') {
    // 记下的选择可能带着上一句的档位：只取身份，这一句的档位以控件为准。
    const identity = {
      kind: selected.kind,
      owner: selected.owner,
      engineId: selected.engineId,
      ref: selected.ref,
    };
    const value = engineThinking?.value;
    return value === undefined ? identity : { ...identity, thinking: value };
  }
  return selected;
}
