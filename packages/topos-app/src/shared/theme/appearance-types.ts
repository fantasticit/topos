import { type SkinManifest } from '@/shared/theme/skin.js';

export interface Appearance {
  readonly font: string;
  readonly typeSize: number;
  readonly skin: SkinManifest;
}
