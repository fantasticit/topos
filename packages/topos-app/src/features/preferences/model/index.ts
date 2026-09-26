export {
  DEFAULT_APP_SHORTCUTS,
  shortcutMatches,
  type AppShortcuts,
} from '@/features/preferences/model/app-shortcuts.js';
export {
  DEFAULT_COMPOSER_SEND_SHORTCUT,
  submitsComposerOnEnter,
  type ComposerSendShortcut,
} from '@/features/preferences/model/composer-shortcut.js';
export { type PreferenceAction } from '@/features/preferences/model/preferences-state.js';
export { type PreferenceService } from '@/features/preferences/model/preferences-service.js';
export {
  BUILT_IN_ANIMATED_PETS,
  DEFAULT_DESKTOP_PET,
  DESKTOP_PETS,
  DESKTOP_PET_V1,
  desktopPetById,
  desktopPetChoices,
  isInstalledDesktopPet,
  type AnimatedDesktopPet,
  type DesktopPetAura,
  type DesktopPetChoice,
  type InstalledDesktopPet,
} from '@/features/preferences/model/desktop-pet-catalog.js';
export type {
  DesktopPetMotionAction,
  DesktopPetMotionProfile,
} from '@/shared/lib/desktop-pet-motion.js';
