import type { TestPlan } from './affected-tests-receipt.mjs';

export interface AffectedRunOptions {
  dir?: string;
  log?: (message: string) => void;
  runTests?: (
    input: string,
    repoRoot: string,
    remoteName: string,
    executePlan?: undefined,
    write?: undefined,
    mode?: string,
  ) => { plans: TestPlan[] };
  mode?: string;
  force?: boolean;
}

export function runAffectedWithReceipt(
  input: string,
  repoRoot: string,
  remoteName: string,
  options?: AffectedRunOptions,
): { skipped: boolean; plans: TestPlan[]; receiptPath: string | null };
export function pushInputForHead(repoRoot: string, remoteName: string): string;
