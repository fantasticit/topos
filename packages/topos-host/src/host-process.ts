import { createProcessContext } from '@topos/core';

import type { HostOptions } from './host-options.js';
import { createLibreOfficePreviewProvider, createPdfPreviewProvider } from './office-preview.js';

export function createHostProcessContext(options: HostOptions) {
  return createProcessContext({
    home: options.home,
    ...(options.homedir === undefined ? {} : { homedir: options.homedir }),
    ...(options.sandbox === undefined ? {} : { sandbox: options.sandbox }),
    previewProviders: [
      createPdfPreviewProvider(),
      ...(options.officePreview === undefined
        ? []
        : [createLibreOfficePreviewProvider(options.officePreview)]),
    ],
  });
}
