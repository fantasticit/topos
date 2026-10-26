import {
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { documentRenderReadinessControl } from './readiness.js';
import { createRendererSource } from './renderer-source.js';
import { documentPreviewProviderContribution } from './preview-provider.js';
import { documentRenderRunContribution, documentRenderToolExtension } from './runtime.js';
import {
  DOCUMENT_RENDER_SETTINGS_METHODS,
  DOCUMENT_RENDER_SETTINGS_SURFACE,
  READINESS_METHOD,
} from './settings.js';
import { documentRenderSettingsControl } from './settings-control.js';
import { RENDER_DOCUMENT_TOOL_NAME } from './tool.js';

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
  },
});

export default plugin;
