import { createProcessContext, type ProcessContext } from '@topos/core';
import { nameWithExtension, type DocumentRenderer } from '@topos/document-render';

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
  /**
   * 接上「Office 预览要不要起转换」的判据。宿主建好之后才答得出（要读插件启用状态），
   * 所以延后接；接上之前一律答「不要」。
   */
  setOfficePreviewGate(gate: () => Promise<boolean>): void;
}

/** 「文档渲染」插件停用时的原因（只进预览接缝的失败记录，资料库回退原件）。 */
const PREVIEW_DISABLED =
  '此 Office 文件暂时无法在此预览：「文档渲染」插件已停用。' +
  '如需预览，请打开「插件」页的「插件」页签，在「内置插件」一组中启用「文档渲染」。';
const PREVIEW_PENDING = '此 Office 文件的预览正在生成，请稍后重新打开。';

/**
 * Office 预览的转换器从哪来：显式给的优先（用例与嵌入宿主）；否则用文档渲染器。
 *
 * 渲染器要等进程上下文建好才造得出来（它要 `runner` / `sandbox`），而预览提供方要在建上下文
 * 时就交进去——所以这里交一个**延后取实例**的转换器，两者仍是同一个渲染器。
 *
 * **两条裁决**（design §十一）：
 * - 预览**跟随「文档渲染」插件的启用状态**：判据是「最终启用的插件里有人申请了文档渲染」，
 *   停用即不在预览路径上起 `soffice`；
 * - 预览**不阻塞发布**：发布时产物插件同步取预览（`announce.ts`），这里对还没转过的文件
 *   立即答「生成中」并在后台转换；转好的 PDF 进渲染器缓存，下一次打开命中 `peekPdf`。
 */
function officePreviewOf(
  options: HostOptions,
  renderer: () => DocumentRenderer | undefined,
  gate: () => Promise<boolean>,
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
      if (current === undefined || !(await gate())) {
        throw new Error(PREVIEW_DISABLED);
      }
      const status = await current.status();
      if (!status.available) {
        throw new Error(status.message);
      }
      const request = { name: nameWithExtension(input.name, input.mediaType), bytes: input.bytes };
      const cached = await current.peekPdf(request);
      if (cached !== undefined) {
        return cached;
      }
      void current.toPdf(request).catch(() => undefined);
      throw new Error(PREVIEW_PENDING);
    },
  };
}

export function createHostProcessContext(options: HostOptions): HostProcess {
  const holder: {
    renderer?: DocumentRenderer | undefined;
    gate: () => Promise<boolean>;
  } = { gate: async () => false };
  const officePreview = officePreviewOf(
    options,
    () => holder.renderer,
    () => holder.gate(),
  );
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
  return {
    context,
    documentRender: holder.renderer,
    setOfficePreviewGate(gate) {
      holder.gate = gate;
    },
  };
}
