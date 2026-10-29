export interface TestPlan {
  script: string;
  packages: string[];
  tests?: string[];
}

export interface TestReceipt {
  version: number;
  tree: string;
  head: string;
  base: string | null;
  plans: TestPlan[];
  finishedAt: string;
}

export interface ReceiptIo {
  out: (text: string) => void;
  err: (text: string) => void;
}

export const RECEIPT_VERSION: number;
export function receiptsDirOf(env?: Record<string, string | undefined>, home?: string): string;
export function receiptPathOf(dir: string, tree: string): string;
export function headTreeOf(repoRoot: string): string;
export function receiptProblem(receipt: unknown, tree: string): string | null;
export function receiptHint(tree: string): string;
export function writeReceiptForHead(
  repoRoot: string,
  plans: TestPlan[],
  options?: { dir?: string; now?: Date; base?: string | null },
): { path: string; receipt: TestReceipt };
export function readReceipt(dir: string, tree: string): TestReceipt | null;
/** 沿用来源：回执的 head 与从那里到当前 HEAD 改过的文档文件。 */
export interface InheritedReceipt {
  readonly from: string;
  readonly files: readonly string[];
}
export function verifyReceipt(
  repoRoot: string,
  options?: { dir?: string },
): {
  ok: boolean;
  tree: string;
  receipt?: TestReceipt;
  inherited?: InheritedReceipt;
  message?: string;
};
export function renderReceipt(receipt: TestReceipt, inherited?: InheritedReceipt): string;
export function runReceiptCommand(
  argv: string[],
  repoRoot: string,
  options?: { dir?: string; io?: ReceiptIo; input?: string },
): number;
