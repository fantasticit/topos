import { exactKeys } from './surface-parse-utils.js';

/** 发行壳持有资产；界面只传公开资产标识，不接收文件路径。 */
export interface DockIconState {
  readonly supported: boolean;
  readonly effectiveAssetId: string;
  readonly choices: readonly string[];
  readonly additionalAssetsAvailable: boolean;
}
export type DesktopAppearanceRequest =
  | { readonly capability: 'appearance.dockState'; readonly input: Readonly<Record<never, never>> }
  | {
      readonly capability: 'appearance.selectDockIcon';
      readonly input: { readonly assetId: string };
    };
export function parseDesktopAppearanceRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): DesktopAppearanceRequest | null {
  if (capability === 'appearance.dockState') {
    return exactKeys(input, []) ? { capability, input: {} } : null;
  }
  if (
    capability === 'appearance.selectDockIcon' &&
    exactKeys(input, ['assetId']) &&
    typeof input.assetId === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(input.assetId)
  ) {
    return { capability, input: { assetId: input.assetId } };
  }
  return null;
}
