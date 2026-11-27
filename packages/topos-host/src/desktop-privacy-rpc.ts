import type { ToposHost } from './host.js';
import { createPrivacyController } from './desktop-behavior.js';
import { readDesktopConfig } from './desktop-config.js';
import { requiredString } from './json-rpc.js';

const controllers = new WeakMap<ToposHost, ReturnType<typeof createPrivacyController>>();
export const PRIVACY_METHODS = [
  'desktop.privacy.read',
  'desktop.privacy.register',
  'desktop.privacy.unregister',
  'desktop.privacy.cover',
  'desktop.privacy.input',
] as const;
export function handleDesktopPrivacy(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
) {
  const preference = readDesktopConfig(host.process.home).privacy ?? {
    idleEnabled: false,
    idleMinutes: 5,
  };
  let controller = controllers.get(host);
  if (controller === undefined) {
    controller = createPrivacyController(preference, Date.now());
    controllers.set(host, controller);
  }
  const generation = controller.snapshot().generation;
  controller.configure(preference);
  controller.tick(Date.now());
  if (method === 'desktop.privacy.register') {
    controller.register(requiredString(params, 'windowId'));
  }
  if (method === 'desktop.privacy.unregister') {
    controller.unregister(requiredString(params, 'windowId'));
  }
  if (method === 'desktop.privacy.cover') {
    controller.cover();
  }
  let consumed = false;
  if (method === 'desktop.privacy.input') {
    consumed = controller.input({
      trusted: params.trusted === true,
      intentional: params.intentional === true,
      now: Date.now(),
    });
  }
  const snapshot = controller.snapshot();
  if (generation !== snapshot.generation) {
    host.emitDesktop('appearance');
  }
  return method === 'desktop.privacy.input' ? { snapshot, consumed } : snapshot;
}
