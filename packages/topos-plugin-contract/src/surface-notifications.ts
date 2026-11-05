import type { SurfacePlatformRequest } from './surface-bridge.js';

export function parseNotificationRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  if (capability === 'notification.requestPermission') {
    return Object.keys(input).length === 0 ? { capability, input: {} } : null;
  }
  if (
    capability !== 'notification.deliver' ||
    Object.keys(input).length !== 2 ||
    typeof input.title !== 'string' ||
    input.title.trim() === '' ||
    typeof input.body !== 'string'
  ) {
    return null;
  }
  return { capability, input: { title: input.title, body: input.body } };
}
