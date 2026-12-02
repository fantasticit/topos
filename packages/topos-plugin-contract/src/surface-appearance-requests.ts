import { recordOf, exactKeys } from './surface-parse-utils.js';
import { parseDesktopAppearanceRequest } from './surface-desktop-appearance.js';
import type { SurfacePlatformRequest } from './surface-bridge.js';

export function parseAppearanceRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  const desktop = parseDesktopAppearanceRequest(capability, input);
  if (desktop !== null) {
    return desktop;
  }
  if (capability === 'appearance.tokens') {
    return exactKeys(input, []) ? { capability, input: {} } : null;
  }
  if (capability === 'appearance.installThemePack') {
    const pack = recordOf(input.pack);
    return exactKeys(input, ['pack']) && pack !== null ? { capability, input: { pack } } : null;
  }
  if (capability === 'appearance.applyTheme') {
    const appearance = recordOf(input.appearance);
    return exactKeys(input, ['appearance']) && appearance !== null
      ? { capability, input: { appearance } }
      : null;
  }
  if (capability === 'appearance.previewThemePack') {
    const pack = recordOf(input.pack);
    return exactKeys(input, ['pack']) && pack !== null ? { capability, input: { pack } } : null;
  }
  if (capability === 'appearance.clearPreview') {
    return exactKeys(input, []) ? { capability, input: {} } : null;
  }
  return null;
}
