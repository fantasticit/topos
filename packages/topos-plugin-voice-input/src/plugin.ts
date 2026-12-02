import { VOICE_INPUT_SURFACE, VOICE_TRANSCRIPTION_SURFACE } from './browser.js';
import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';
import { VOICE_METHODS, createVoiceControl } from './control.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const voiceControl = createVoiceControl();
    for (const method of VOICE_METHODS) {
      registrar.register('control', method, voiceControl);
    }
    registrar.register('surface', 'voice-input-settings', {
      definition: VOICE_INPUT_SURFACE,
      entry: 'dist/surface-app/embedded.js',
      export: 'mountPluginSurface',
    });
    registrar.register('surface', VOICE_TRANSCRIPTION_SURFACE.id, {
      definition: VOICE_TRANSCRIPTION_SURFACE,
      entry: 'dist/surface-app/embedded.js',
      export: 'mountVoiceTranscription',
    });
  },
});
export default plugin;
