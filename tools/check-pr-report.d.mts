export interface PrComment {
  id: number;
  body: string;
  createdAt: string;
  author: string;
}

export interface PrReportInput {
  number: number;
  head: string;
  files: string[];
  labels: string[];
  comments: PrComment[];
}

export interface GateException {
  reason: string;
  author: string;
}

export interface PrReportOutcome {
  ok: boolean;
  exception: GateException | null;
  messages: string[];
}

export const STATUS_CONTEXT: string;
export const EXCEPTION_LABEL: string;
export function touchesInterface(files: readonly string[]): boolean;
export function isReport(body: unknown): boolean;
export function latestReport(comments: readonly PrComment[]): PrComment | null;
export function reportHeadOf(body: string): string | null;
export function reportPassed(body: string): boolean;
export function hasAttachment(body: string): boolean;
export function exceptionOf(
  labels: readonly string[],
  comments: readonly PrComment[],
): GateException | null;
export function evaluatePrReport(input: PrReportInput): PrReportOutcome;
export function prNumberOfEvent(event: unknown): number | null;
export function collectPrInput(
  fetchImpl: typeof fetch,
  options: { token: string; repository: string; number: number },
): Promise<PrReportInput>;
export function postStatus(
  fetchImpl: typeof fetch,
  options: {
    token: string;
    repository: string;
    sha: string;
    state: 'success' | 'failure';
    description: string;
    targetUrl?: string;
  },
): Promise<void>;
