import type { PluginHtmlPreviewAccess } from '@topos/plugin-node-api';

import { grantHtmlPreview } from './html-preview.js';

export function createPluginHtmlPreviewAccess(host: object): PluginHtmlPreviewAccess {
  return Object.freeze({
    grant: (html: string) => grantHtmlPreview(host, html),
  });
}
