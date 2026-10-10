import type { FailureLocation, RemovalPlan, WorkspacePackage } from './plugin-removal-plan.mjs';

export interface CommandStep {
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
}

export interface CheckStep {
  readonly name: string;
  readonly check: (root: string) => string | undefined;
}

export type VerificationStep = CommandStep | CheckStep;

export interface StepResult {
  readonly name: string;
  readonly status: 'passed' | 'failed' | 'skipped';
  readonly durationMs: number;
  readonly log?: string;
  readonly failure?: FailureLocation | undefined;
}

export interface VerificationReport {
  readonly mode: 'remove' | 'empty';
  readonly scratch: string;
  readonly kept: boolean;
  readonly plan?: RemovalPlan;
  readonly edits?: readonly { readonly file: string; readonly keys: readonly string[] }[];
  readonly steps: readonly StepResult[];
  readonly ok: boolean;
  readonly firstFailure?: StepResult | undefined;
}

export interface VerificationOptions {
  readonly repoRoot: string;
  readonly targets?: readonly string[];
  readonly closure?: boolean;
  readonly empty?: boolean;
  readonly keep?: boolean;
  readonly ref?: string;
  readonly scratchParent?: string;
  readonly platform?: readonly string[];
  readonly exempt?: readonly string[];
  readonly steps?: readonly VerificationStep[];
  readonly onStep?: (name: string) => void;
}

export interface ParsedArguments {
  readonly targets: string[];
  readonly closure: boolean;
  readonly empty: boolean;
  readonly keep: boolean;
  readonly ref: string;
}

export function parseArguments(argv: readonly string[]): ParsedArguments;
export function defaultSteps(options: {
  readonly empty: boolean;
  readonly forbidden: readonly string[];
}): VerificationStep[];
export function applyPlan(
  root: string,
  plan: RemovalPlan,
  workspace: readonly WorkspacePackage[],
  options?: { readonly empty?: boolean },
): { readonly file: string; readonly keys: readonly string[] }[];
export function verifyPluginRemoval(options: VerificationOptions): VerificationReport;
export function formatReport(report: VerificationReport): string;
