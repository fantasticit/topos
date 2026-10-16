/**
 * 就绪自报（平台通用口子 `declares.readiness`，`openspec/changes/topos-plugin-readiness-status`）：
 * 「插件」页列插件时平台调这个 control，把不可用时那句话并进卡片的「已启用，但……」。
 *
 * 答的是本插件渲染器的状态（`renderer-source.ts`：与运行装配同一个实例），那句话是渲染器
 * 现成的面向用户文案；平台不解释它。
 */
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import type { RendererSource } from './renderer-source.js';
import { READINESS_METHOD } from './settings.js';

export type ReadinessAnswer =
  { readonly ready: true } | { readonly ready: false; readonly needsConfig: string };

export function createReadinessHandler(renderers: RendererSource) {
  return async function handle(context: PluginControlContext): Promise<ReadinessAnswer> {
    if (context.runtime === undefined) {
      // 拿不到进程上下文就不知道；抛出去，平台按「不知道」处理，不替它编一句话。
      throw new ControlError(
        'DOCUMENT_RENDER_STATUS_UNAVAILABLE',
        '当前应用没有提供检测文档渲染所需的运行环境。请更新到最新版本的应用后重试。',
      );
    }
    const status = await renderers.of(context.runtime).status();
    return status.available ? { ready: true } : { ready: false, needsConfig: status.message };
  };
}

export function documentRenderReadinessControl(renderers: RendererSource) {
  return controlContribution([READINESS_METHOD], createReadinessHandler(renderers));
}
