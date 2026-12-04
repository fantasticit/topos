/**
 * 就绪探测预热：后台服务起来时就对本进程的渲染器问一次状态。
 *
 * 「插件」页列插件时平台会调本插件的就绪自报（`readiness.ts`），而渲染器第一次答要在沙箱里
 * 跑一遍 `soffice --version`（实测约 0.3 s），首屏那一串串行请求就被它拖住。渲染器自带状态
 * 缓存，且同一时刻只探测一次（`@topos/document-render` 的 `cachedStatus`）；这里在进程刚起来时
 * 先问一次，之后的就绪询问拿到的就是在途或已落定的那一份。
 *
 * 用的是平台交给所有插件的通用后台服务口子，平台不需要知道这件事。
 */
import {
  idleBackgroundLifecycle,
  backgroundServiceContribution,
  type PluginBackgroundServiceContribution,
} from '@topos/plugin-node-api';

import type { RendererSource } from './renderer-source.js';

export const DOCUMENT_RENDER_WARMUP_SERVICE = 'document-render-warmup';

export function documentRenderWarmupService(
  renderers: RendererSource,
): PluginBackgroundServiceContribution {
  return backgroundServiceContribution((context) => {
    if (context.runtime !== undefined) {
      /*
       * 不等它：预热不许拖住后台服务的启动。失败也吞掉——缓存里没有结果，下一次就绪询问
       * 照常自己去探测并如实回答，这里不替它编结论。
       */
      void renderers
        .of(context.runtime)
        .status()
        .catch(() => undefined);
    }
    return Object.freeze({
      close: (): void => undefined,
      lifecycle: idleBackgroundLifecycle,
    });
  });
}
