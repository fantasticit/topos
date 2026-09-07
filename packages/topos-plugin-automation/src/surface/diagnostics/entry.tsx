import type { HostBridge } from '@topos/ui/rpc.js';
import { DiagnosticsExportSection } from './ui/DiagnosticsExportSection.js';
import {
  loadDiagnosticsTargets,
  exportDiagnostics,
  revealDiagnostics,
} from './data/diagnostics-commands.js';
export function AutomationDiagnostics({ bridge }: { readonly bridge: HostBridge | undefined }) {
  if (bridge === undefined) {
    return null;
  }
  return (
    <DiagnosticsExportSection
      onLoadTargets={() => loadDiagnosticsTargets(bridge)}
      onExport={(selection) => exportDiagnostics(bridge, selection)}
      onReveal={() => revealDiagnostics(bridge)}
    />
  );
}
