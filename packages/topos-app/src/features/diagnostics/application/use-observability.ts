import type { DiagnosticsPort } from '../model/diagnostics-port.js';
import { failedRunsOf, type RunLedger } from '../model/run-ledger.js';
export function diagnosticsWithRuns(
  service: Omit<DiagnosticsPort, 'failedRuns'> | undefined,
  runs: RunLedger,
): DiagnosticsPort | undefined {
  return service === undefined ? undefined : { ...service, failedRuns: failedRunsOf(runs) };
}
