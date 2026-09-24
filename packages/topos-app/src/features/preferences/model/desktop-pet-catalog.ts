import idleImage from '@/assets/xiaoda-pet.png';
import sittingImage from '@/assets/xiaoda-pet-sitting.png';
import workingFrame01 from '@/assets/xiaoda-pet-working-01.png';
import workingFrame02 from '@/assets/xiaoda-pet-working-02.png';
import workingFrame03 from '@/assets/xiaoda-pet-working-03.png';
import workingFrame04 from '@/assets/xiaoda-pet-working-04.png';
import workingFrame05 from '@/assets/xiaoda-pet-working-05.png';
import workingFrame06 from '@/assets/xiaoda-pet-working-06.png';
import { BRAND_NAME } from '@/shared/lib/brand.js';

/** 桌宠可扩展，但绝不替换固定品牌 Logo 与 App Icon。 */
export const DESKTOP_PET_V1 = {
  id: 'xiaoda-v1',
  name: `${BRAND_NAME}桌宠 V1`,
  version: 1,
  assets: {
    idle: idleImage,
    sitting: sittingImage,
    working: [
      workingFrame01,
      workingFrame02,
      workingFrame03,
      workingFrame04,
      workingFrame05,
      workingFrame06,
    ],
  },
} as const;

export interface InstalledDesktopPet {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly origin: 'user';
  readonly spriteVersionNumber: 2;
  readonly columns: 8;
  readonly rows: 11;
  readonly cellWidth: 192;
  readonly cellHeight: 208;
  readonly spritesheet: string;
}

export type DesktopPetChoice = typeof DESKTOP_PET_V1 | InstalledDesktopPet;

export function isInstalledDesktopPet(pet: DesktopPetChoice): pet is InstalledDesktopPet {
  return 'spritesheet' in pet;
}

export const DESKTOP_PETS = [DESKTOP_PET_V1] as const;
export const DEFAULT_DESKTOP_PET = DESKTOP_PET_V1;
