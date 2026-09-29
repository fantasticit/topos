export const WORK_STATUS: readonly ['thinking', 'working', 'waiting', 'success', 'error'];

export interface PetMoveAnimation {
  readonly clip: string;
  readonly leadSec: number;
  readonly tailSec: number;
  readonly minDist: number;
  readonly maxDist: number;
}

export interface PetAnimationCategory {
  readonly id: string;
  readonly weight: number;
  readonly actions: readonly string[];
  readonly noMirror?: boolean;
}

export interface PetAnimations {
  readonly idle?: readonly string[];
  readonly turn?: readonly string[];
  readonly drag?: readonly string[];
  readonly clicks?: readonly string[];
  readonly touch?: Readonly<Record<string, readonly string[]>>;
  readonly moves?: readonly PetMoveAnimation[];
  readonly categories?: readonly PetAnimationCategory[];
  readonly workStatus?: Readonly<Record<string, readonly string[]>>;
}

export interface PetClip {
  readonly duration: number;
}

export interface PetManifest {
  readonly renderer: 'topos-video';
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly canvas: {
    readonly width: number;
    readonly height: number;
    readonly feetY: number;
    readonly hitBox: readonly number[];
  };
  readonly clips: Readonly<Record<string, PetClip>>;
  readonly animations: PetAnimations;
  readonly weights: Readonly<Record<string, number>>;
}

export function defaultAnimations(ids: readonly string[]): PetAnimations;
export function petVersionFieldPath(value: unknown, path?: string): string | undefined;
export function assertNoPetVersionFields(value: unknown): void;
export function mergePetManifest(
  existing: Pick<PetManifest, 'animations' | 'weights' | 'clips'> | undefined,
  next: {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly durations: Readonly<Record<string, number>>;
    readonly animations: PetAnimations;
  },
): PetManifest;
