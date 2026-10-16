import { createProcessContext, type ProcessContext } from '@topos/core';
import type { DocumentRenderer } from '@topos/document-render';

import type { HostOptions } from './host-options.js';
import { createImageThumbnailProvider } from './image-preview.js';
import {
  createBuiltInDirectPreviewProviders,
  createLibreOfficePreviewProvider,
  type ConfiguredOfficePreviewOptions,
} from './office-preview.js';

export interface HostProcess {
  readonly context: ProcessContext;
  /** 本进程唯一的文档渲染器；组合根没给工厂时缺席。 */
  readonly documentRender: DocumentRenderer | undefined;
}

/**
 * Office 预览的转换器从哪来：显式给的优先（用例与嵌入宿主）；否则用文档渲染器的 `toPdf`。
 *
 * 渲染器要等进程上下文建好才造得出来（它要 `runner` / `sandbox`），而预览提供方要在建上下文
 * 时就交进去——所以这里交一个**延后取实例**的转换器，两者仍是同一个渲染器。
 */
function officePreviewOf(
  options: HostOptions,
  renderer: () => DocumentRenderer | undefined,
): ConfiguredOfficePreviewOptions | undefined {
  if (options.officePreview !== undefined) {
    return options.officePreview;
  }
  if (options.documentRender === undefined) {
    return undefined;
  }
  return {
    convert: async (input) => {
      const current = renderer();
      if (current === undefined) {
        throw new Error('文档渲染尚未就绪，请稍后重新打开此文件。');
      }
      return current.toPdf({ name: input.name, bytes: input.bytes });
    },
  };
}

export function createHostProcessContext(options: HostOptions): HostProcess {
  const holder: { renderer?: DocumentRenderer | undefined } = {};
  const officePreview = officePreviewOf(options, () => holder.renderer);
  const context = createProcessContext({
    home: options.home,
    ...(options.homedir === undefined ? {} : { homedir: options.homedir }),
    ...(options.sandbox === undefined ? {} : { sandbox: options.sandbox }),
    previewProviders: [
      ...createBuiltInDirectPreviewProviders(),
      /*
       * **图片这一档不要求部署方注入任何东西**，与 Office 那一档刻意不同：它不起进程、
       * 不碰本机可执行文件，只用 `node:zlib`。所以它无条件装上，缺省就是能用的。
       *
       * 命令行那一侧（`runtime-scopes.ts`）照旧只接文本摘录——那不是缺陷：接缝的降级
       * 形态本来就是可用状态，没有缩略图的宿主里图片退回内嵌文件行。
       */
      createImageThumbnailProvider(),
      /*
       * **Office 这一档只要配了转换器就注册**，不按启动时的探测结果决定：没装 LibreOffice
       * 时它的 `generate` 抛一句面向用户的原因、资料库回退原件；装上之后（状态缓存过期）
       * 下一次打开就有预览，不必重启后台服务（design §十一）。
       */
      ...(officePreview === undefined ? [] : [createLibreOfficePreviewProvider(officePreview)]),
    ],
  });
  holder.renderer = options.documentRender?.(context);
  return { context, documentRender: holder.renderer };
}
