/**
 * 命令行组合根的文档渲染器：**每个进程上下文一个实例**（`topos-office-render` design §四 方案 A）。
 *
 * 只出现格式无关的名字——本包源码树守着领域无关禁词表，格式知识全在 `@topos/document-render`。
 *
 * 实例挂在 `ProcessContext` 上（`WeakMap`），由 `openProcess` 具体化；不经 `openProcess` 造出来的
 * 上下文第一次被问到时按产线那一份补上，保证同一个上下文永远只有一个渲染器。
 */
import type { ProcessContext } from '@topos/core';
import { createProcessDocumentRenderer, type DocumentRenderer } from '@topos/document-render';

export type DocumentRenderFactory = (context: ProcessContext) => DocumentRenderer;

const renderers = new WeakMap<ProcessContext, DocumentRenderer>();

/** 产线工厂：取上下文自己的执行、沙箱与配置存储。 */
export function productionDocumentRender(
  env: Readonly<Record<string, string | undefined>> | undefined,
): DocumentRenderFactory {
  return (context) =>
    createProcessDocumentRenderer(
      {
        home: context.home,
        homedir: context.homedir,
        docs: context.docs,
        runner: context.runner,
        sandbox: context.sandbox,
      },
      env === undefined ? {} : { env },
    );
}

export function attachDocumentRender(
  context: ProcessContext,
  factory: DocumentRenderFactory,
): void {
  renderers.set(context, factory(context));
}

export function documentRenderOf(context: ProcessContext): DocumentRenderer {
  const existing = renderers.get(context);
  if (existing !== undefined) {
    return existing;
  }
  const created = productionDocumentRender(undefined)(context);
  renderers.set(context, created);
  return created;
}
