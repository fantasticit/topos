import type { SurfacePlatformRequest } from './surface-bridge.js';

function isNotificationContent(
  input: Readonly<Record<string, unknown>>,
): input is { title: string; body: string } {
  return (
    typeof input.title === 'string' && input.title.trim() !== '' && typeof input.body === 'string'
  );
}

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
    !isNotificationContent(input)
  ) {
    return null;
  }
  return { capability, input: { title: input.title, body: input.body } };
}
