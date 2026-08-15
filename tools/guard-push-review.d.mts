import type { GitSubcommand } from './guard-git-branch.mjs';

export function commandHasRealPush(command: string): boolean;
export function realPushCommands(command: string): GitSubcommand[];
export function reviewSatisfied(headSha: string | null, markerSha: string | null): boolean;
