/**
 * 本插件自己的渲染器：**每个插件代、每个进程上下文惰性造一个**（`topos-office-render` design
 * 「平台侧重做」一节）。
 *
 * 渲染器要的四样主机事实——子进程执行器、沙箱、用户配置存储、数据根——平台早已经
 * `ProcessContext` 交给所有插件（运行贡献的 `workspace.process`、control 的 `runtime`），
 * 不需要平台为它另开口子。运行装配、就绪自报与配置页三个入口问的是同一个实例，状态缓存、
 * 转换队列与页图缓存因此只有一份；`plugin.ts` 每次激活新建一份来源，旧代的实例随旧代一起丢掉。
 */
import type { ProcessContext } from '@topos/core';
import { createProcessDocumentRenderer, type DocumentRenderer } from '@topos/document-render';

export type RendererFactory = (process: ProcessContext) => DocumentRenderer;

export interface RendererSource {
  of(process: ProcessContext): DocumentRenderer;
}

/** 产线那一份：渲染器的事实全部取自这个进程上下文。 */
export function processRendererOf(process: ProcessContext): DocumentRenderer {
  return createProcessDocumentRenderer({
    home: process.home,
    homedir: process.homedir,
    docs: process.docs,
    runner: process.runner,
    sandbox: process.sandbox,
  });
}

export function createRendererSource(factory: RendererFactory = processRendererOf): RendererSource {
  const made = new WeakMap<ProcessContext, DocumentRenderer>();
  return Object.freeze({
    of(process: ProcessContext): DocumentRenderer {
      const existing = made.get(process);
      if (existing !== undefined) {
        return existing;
      }
      const renderer = factory(process);
      made.set(process, renderer);
      return renderer;
    },
  });
}
