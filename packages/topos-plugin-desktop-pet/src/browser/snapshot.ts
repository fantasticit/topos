import { desktopPetChoiceOf, type AnimatedDesktopPet } from './catalog.js';
import { petPhaseOf, type PetPhase } from './choreography.js';
import { isDesktopPetScale } from './scale.js';

export interface DesktopPetSnapshot {
  readonly visible: boolean;
  readonly selectedPetId: string;
  readonly petScale: number;
  readonly phase: PetPhase | undefined;
  readonly pet?: AnimatedDesktopPet | undefined;
}

export const DEFAULT_DESKTOP_PET_SNAPSHOT: DesktopPetSnapshot = Object.freeze({
  visible: true,
  selectedPetId: 'mai-senpai',
  petScale: 1,
  phase: 'idle',
});

function hasLegacyVersion(value: Record<string, unknown>): boolean {
  return (
    Object.hasOwn(value, 'version') ||
    Object.hasOwn(value, 'schemaVersion') ||
    Object.hasOwn(value, 'spriteVersionNumber')
  );
}

/** 本地恢复与跨窗口广播共用的 owner 输入边界。 */
export function desktopPetSnapshotOf(value: unknown): DesktopPetSnapshot | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  if (
    hasLegacyVersion(row) ||
    typeof row.visible !== 'boolean' ||
    typeof row.selectedPetId !== 'string'
  ) {
    return undefined;
  }
  const pet = row.pet === undefined ? undefined : desktopPetChoiceOf(row.pet);
  if (row.pet !== undefined && pet === undefined) {
    return undefined;
  }
  const phase = petPhaseOf(row.phase);
  const petScale = isDesktopPetScale(row.petScale) ? row.petScale : 1;
  if (phase === row.phase && petScale === row.petScale && pet === row.pet) {
    return value as DesktopPetSnapshot;
  }
  return {
    visible: row.visible,
    selectedPetId: row.selectedPetId,
    petScale,
    phase,
    ...(pet === undefined ? {} : { pet }),
  };
}
