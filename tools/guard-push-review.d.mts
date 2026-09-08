import type { GitSubcommand } from './guard-git-branch.mjs';

export function commandHasRealPush(command: string): boolean;
export function realPushCommands(command: string): GitSubcommand[];
export function reviewSatisfied(headSha: string | null, markerSha: string | null): boolean;
export function isNonCodePath(file: string): boolean;
export function codeChangedIn(files: readonly string[]): boolean;
export function diffArgsFor(markerSha: string): string[];
export function logArgsFor(markerSha: string): string[];
export function mergedFileList(...outputs: string[]): string[];
export function codeChangedFromDiff(diffOutput: string | null): boolean | null;
export function isRecordedSha(value: unknown): boolean;
export function releaseNoticeOf(markerSha: string, changedFiles: readonly string[]): string;
export function reviewStillValid(
  headSha: string | null,
  markerSha: string | null,
  codeChangedSince: (markerSha: string) => boolean | null,
): boolean;
