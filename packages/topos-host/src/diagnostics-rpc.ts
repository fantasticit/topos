import { selectionOf } from './plugin-diagnostics.js';

import { collectDiagnosticsTargets, type DiagnosticsTargets } from './diagnostics/targets.js';
import {
  createDiagnostics,
  type DiagnosticsExportReceipt,
  type DiagnosticsPort,
} from './diagnostics/export.js';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';

export const DIAGNOSTICS_METHODS = [
  'diagnostics.targets',
  'diagnostics.export',
  'diagnostics.reveal-export',
] as const;

export type DiagnosticsResult =
  DiagnosticsTargets | DiagnosticsExportReceipt | { readonly path: string };

const HANDLERS: Record<
  string,
  (
    host: ToposHost,
    port: DiagnosticsPort,
    params: Record<string, unknown>,
  ) => Promise<DiagnosticsResult>
> = {
  'diagnostics.targets': async (host) => collectDiagnosticsTargets(host),
  'diagnostics.export': async (_host, port, params) => port.export(selectionOf(params)),
  'diagnostics.reveal-export': async (_host, port) => port.reveal(),
};

export function handleDiagnostics(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<DiagnosticsResult> {
  const run = HANDLERS[method];
  if (run === undefined) {
    throw new HostError('UNKNOWN_METHOD', `未知方法 ${method}`, { rpcCode: -32601 });
  }
  return run(host, createDiagnostics(host), params);
}
