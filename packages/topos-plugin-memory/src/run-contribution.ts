import { runContribution, type PluginRunContribution } from '@topos/plugin-node-api';

import { MEMORY_PROMPT_FLAG } from './runtime.js';

/** Memory owner 在运行期保存主模型真实窗口的内部配置口袋。 */
export const MEMORY_MODEL_CONTEXT_KEY = 'topos.memory.model';

export interface MemoryModelContext {
  readonly contextWindowTokens?: number | undefined;
}

function validContextWindow(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

/** 主模型事实由通用运行上下文提供；Memory 只投影真实值，不制造模型上限。 */
export function memoryModelRunContribution(): PluginRunContribution {
  return runContribution({
    materialize: ({ model }) => {
      const contextWindowTokens = validContextWindow(model.contextWindowTokens);
      return {
        extensions: {
          [MEMORY_MODEL_CONTEXT_KEY]: Object.freeze(
            contextWindowTokens === undefined ? {} : { contextWindowTokens },
          ),
        },
        promptFlags: { [MEMORY_PROMPT_FLAG]: true },
      };
    },
  });
}
