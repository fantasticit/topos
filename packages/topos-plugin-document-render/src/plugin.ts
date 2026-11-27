import {
  toolExtensionContribution,
  STORAGE_MAINTENANCE_KIND,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { documentRenderReadinessControl } from './readiness.js';
import { createRendererSource } from './renderer-source.js';
import { documentStorageMaintenance } from './storage-maintenance.js';
import { documentPreviewProviderContribution } from './preview-provider.js';
import { documentRenderRunContribution, documentRenderToolExtension } from './runtime.js';
import {
  DOCUMENT_RENDER_SETTINGS_METHODS,
  DOCUMENT_RENDER_SETTINGS_SURFACE,
  READINESS_METHOD,
} from './settings.js';
import { documentRenderSettingsControl } from './settings-control.js';
import { RENDER_DOCUMENT_TOOL_NAME } from './tool.js';
import { DOCUMENT_RENDER_WARMUP_SERVICE, documentRenderWarmupService } from './warmup.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    // 本代的渲染器来源：运行装配、就绪自报与配置页共用；下一代激活时换一份新的。
    const renderers = createRendererSource();
    registrar.register(
      'tool',
      RENDER_DOCUMENT_TOOL_NAME,
      toolExtensionContribution(documentRenderToolExtension()),
    );
    registrar.register('run', 'document-render', documentRenderRunContribution(renderers));
    registrar.register(
      'preview-provider',
      'document-render',
      documentPreviewProviderContribution(renderers),
    );
    const settings = documentRenderSettingsControl(renderers);
    for (const method of DOCUMENT_RENDER_SETTINGS_METHODS) {
      registrar.register('control', method, settings);
    }
    registrar.register('control', READINESS_METHOD, documentRenderReadinessControl(renderers));
    registrar.register(
      'surface',
      DOCUMENT_RENDER_SETTINGS_SURFACE.id,
      Object.freeze({
        definition: DOCUMENT_RENDER_SETTINGS_SURFACE,
        entry: 'dist/surface-app/embedded.js',
        export: 'mountPluginSurface',
      }),
    );
    // 进程一起来就先探测一次，首屏那次就绪询问拿到的是在途或已落定的结果（`warmup.ts`）。
    registrar.register(
      'background-service',
      DOCUMENT_RENDER_WARMUP_SERVICE,
      documentRenderWarmupService(renderers),
    );
    registrar.register(STORAGE_MAINTENANCE_KIND, 'local-cache', documentStorageMaintenance());
  },
});

export default plugin;
