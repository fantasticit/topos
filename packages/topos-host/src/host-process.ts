import { createNodeProcessRunner } from '@topos/core/deploy';
import { createExecutionRunner } from './native/execution-runner.js';
import type { ToposHost } from './host.js';
import { createProcessContext } from '@topos/core';

import type { HostOptions } from './host-options.js';
import { createPluginPreviewProvider } from './plugin-preview.js';
import { createImageThumbnailProvider } from './image-preview.js';
import {
  createBuiltInDirectPreviewProviders,
  createLibreOfficePreviewProvider,
} from './office-preview.js';

export function createHostProcessContext(options: HostOptions, hostOf: () => ToposHost) {
  const process = createProcessContext({
    home: options.home,
    runner: createExecutionRunner(createNodeProcessRunner(), hostOf),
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
      ...(options.officePreview === undefined
        ? []
        : [createLibreOfficePreviewProvider(options.officePreview)]),
      ...(options.pluginContributions === undefined
        ? []
        : [
            createPluginPreviewProvider(options.pluginContributions, () => {
              if (process === undefined) {
                throw new Error('预览接缝尚未建立。');
              }
              return process;
            }),
          ]),
    ],
  });
  return process;
}
