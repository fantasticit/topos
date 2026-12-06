import {
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import {
  AUTOMATION_DIAGNOSTICS_SURFACE,
  AUTOMATION_FAILURE_NOTICES_SURFACE,
  AUTOMATION_SURFACE,
  AUTOMATION_SETTINGS_SURFACE,
} from './browser.js';
import { automationCliCommand } from './node/cli-command.js';
import { automationBackgroundService } from './node/background-service.js';
import { AUTOMATION_METHODS, automationControl } from './node/control.js';
import { automationPromptDir } from './node/prompts.js';
import { AUTOMATION_TOOL_NAMES, automationToolExtension } from './node/tools/index.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const tools = toolExtensionContribution(automationToolExtension());
    for (const toolId of AUTOMATION_TOOL_NAMES) {
      registrar.register('tool', toolId, tools);
    }
    registrar.register('prompt', 'automation', automationPromptDir());
    for (const method of AUTOMATION_METHODS) {
      registrar.register('control', method, automationControl);
    }
    registrar.register(
      'surface',
      AUTOMATION_SURFACE.id,
      Object.freeze({
        definition: AUTOMATION_SURFACE,
        entry: 'dist/surface-app/embedded.js',
        export: 'mountPluginSurface',
      }),
    );
    registrar.register(
      'surface',
      AUTOMATION_DIAGNOSTICS_SURFACE.id,
      Object.freeze({
        definition: AUTOMATION_DIAGNOSTICS_SURFACE,
        entry: 'dist/surface-app/diagnostics-embedded.js',
        export: 'mountPluginSurface',
      }),
    );
    registrar.register(
      'surface',
      AUTOMATION_SETTINGS_SURFACE.id,
      Object.freeze({
        definition: AUTOMATION_SETTINGS_SURFACE,
        entry: 'dist/surface-app/settings-embedded.js',
        export: 'mountPluginSurface',
      }),
    );
    registrar.register(
      'surface',
      AUTOMATION_FAILURE_NOTICES_SURFACE.id,
      Object.freeze({
        definition: AUTOMATION_FAILURE_NOTICES_SURFACE,
        entry: 'dist/surface-app/embedded.js',
        export: 'mountAutomationFailureNoticesSurface',
      }),
    );
    registrar.register('background-service', 'automation-scheduler', automationBackgroundService);
    registrar.register('cli-command', 'automation', automationCliCommand);
  },
});

export default plugin;
