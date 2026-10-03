export {
  PET_ATLAS_COLUMNS,
  PET_ATLAS_HEIGHT,
  PET_ATLAS_ROWS,
  PET_ATLAS_WIDTH,
  PET_CELL_HEIGHT,
  PET_CELL_WIDTH,
  PET_MAX_TEXTURE_SIZE,
  installUserPet,
  motionManifestProblem,
  petManifestProblem,
  petsRoot,
  readUserPet,
  readUserPets,
  type PetPackageInput,
  type StoredDesktopPet,
  type StoredPetMotion,
  type StoredPetMotionAction,
  type StoredPetWebglMotion,
} from './store.js';

export const DESKTOP_PET_PLUGIN_ID = '@topos/plugin-desktop-pet';

export {
  DEFAULT_DESKTOP_PET_PREFERENCES,
  DESKTOP_PET_PREFERENCES_KEY,
  readDesktopPetPreferences,
  writeDesktopPetPreferences,
  type DesktopPetPreferences,
} from './preferences.js';

export { DESKTOP_PET_INSTALL_TOOL_NAME, createDesktopPetInstallTool } from './tool.js';
export {
  DESKTOP_PET_CONFIG_KEY,
  desktopPetToolExtension,
  type DesktopPetConfig,
} from './runtime.js';
