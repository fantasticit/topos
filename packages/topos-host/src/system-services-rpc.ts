import {
  briefingSnapshot,
  generateBriefing,
  readBriefing,
  cancelBriefing,
  acknowledgeBriefing,
} from './briefing.js';
import { releaseUpdateCall } from './updates/service.js';
import type { ToposHost } from './host.js';
import { requiredString } from './json-rpc.js';
import { onlyKeys } from './local-document.js';
import { queryUsage, exportUsage, usageExportPreview } from './usage/query.js';
import { usageQueryOf } from './usage/filter.js';
import {
  prepareDiagnostics,
  exportDiagnostics,
  discardDiagnostics,
  diagnosticExportPreview,
} from './diagnostics/snapshot.js';
import { diagnosticSelectionOf } from './diagnostics/selection.js';
import { diagnosticSources } from './diagnostics/sources.js';
import {
  readLogPolicy,
  updateLogPolicy,
  diagnosticLogLocations,
  readCrashPreparation,
  clearCrashPreparation,
} from './diagnostics/log-policy.js';
import { readAbout, readComponentVersions, readLicenses } from './about/components.js';
import {
  inspectLocalUpdate,
  verifyLocalUpdate,
  readUpdatePreparation,
  scheduleUpdatePreparation,
  cancelUpdatePreparation,
} from './update-preparation.js';

type Method = (host: ToposHost, params: Record<string, unknown>, signal?: AbortSignal) => unknown;
function checked(params: Record<string, unknown>, allowed: readonly string[]) {
  onlyKeys(params, allowed);
  return params;
}
export const SYSTEM_SERVICE_METHODS: Readonly<Record<string, Method>> = {
  'briefing.read': (host, params, signal) =>
    readBriefing(host, requiredString(checked(params, ['workspaceId']), 'workspaceId'), signal),
  'briefing.generate': (host, params, signal) =>
    generateBriefing(
      host,
      requiredString(checked(params, ['workspaceId', 'requestId']), 'workspaceId'),
      requiredString(params, 'requestId'),
      signal,
    ),
  'briefing.cancel': (host, params) =>
    cancelBriefing(
      host,
      requiredString(checked(params, ['workspaceId', 'requestId']), 'workspaceId'),
      requiredString(params, 'requestId'),
    ),
  'briefing.acknowledge': (host, params) =>
    acknowledgeBriefing(
      host,
      requiredString(checked(params, ['workspaceId', 'revision']), 'workspaceId'),
      requiredString(params, 'revision'),
    ),
  'briefing.snapshot': (host, params, signal) =>
    briefingSnapshot(host, requiredString(checked(params, ['workspaceId']), 'workspaceId'), signal),
  'diagnostics.export-preview': (host, params, signal) => {
    checked(params, ['snapshotId', 'sha256']);
    return diagnosticExportPreview(
      host,
      requiredString(params, 'snapshotId'),
      requiredString(params, 'sha256'),
      signal,
    );
  },
  'usage.export-preview': (host, params, signal) =>
    usageExportPreview(host, requiredString(checked(params, ['snapshotId']), 'snapshotId'), signal),
  'diagnostics.sources': (host, params) => {
    checked(params, []);
    return diagnosticSources(host);
  },
  'usage.query': (host, params, signal) => queryUsage(host, usageQueryOf(params), signal),
  'usage.export': (host, params, signal) => {
    checked(params, ['snapshotId', 'destinationToken']);
    return exportUsage(
      host,
      requiredString(params, 'snapshotId'),
      requiredString(params, 'destinationToken'),
      signal,
    );
  },
  'diagnostics.prepare': (host, params, signal) =>
    prepareDiagnostics(host, diagnosticSelectionOf(params), signal),
  'diagnostics.export': (host, params, signal) => {
    checked(params, ['snapshotId', 'sha256', 'destinationToken']);
    return exportDiagnostics(
      host,
      requiredString(params, 'snapshotId'),
      requiredString(params, 'sha256'),
      requiredString(params, 'destinationToken'),
      signal,
    );
  },
  'diagnostics.discard': (host, params, signal) =>
    discardDiagnostics(host, requiredString(checked(params, ['snapshotId']), 'snapshotId'), signal),
  'diagnostics.log-policy.read': (host, params) => {
    checked(params, []);
    return readLogPolicy(host);
  },
  'diagnostics.log-policy.update': (host, params) => updateLogPolicy(host, params),
  'diagnostics.log-locations': (host, params) => {
    checked(params, []);
    return diagnosticLogLocations(host);
  },
  'diagnostics.crash-preparation.read': (host, params) => {
    checked(params, []);
    return readCrashPreparation(host);
  },
  'diagnostics.crash-preparation.clear': (host, params) => {
    checked(params, []);
    return clearCrashPreparation(host);
  },
  'release-update.read': (host, params) => releaseUpdateCall(host, 'read', params),
  'release-update.check': (host, params) => releaseUpdateCall(host, 'check', params),
  'release-update.download': (host, params) => releaseUpdateCall(host, 'download', params),
  'about.read': (host, params) => {
    checked(params, []);
    return readAbout(host);
  },
  'about.components': (host, params, signal) => {
    checked(params, []);
    return readComponentVersions(host, signal);
  },
  'about.licenses': (host, params, signal) => {
    checked(params, []);
    return readLicenses(host, signal);
  },
  'local-update.verify': (host, params, signal) => {
    checked(params, ['candidateId', 'envelope']);
    return verifyLocalUpdate(host, requiredString(params, 'candidateId'), params.envelope, signal);
  },
  'local-update.inspect': (host, params, signal) =>
    inspectLocalUpdate(host, requiredString(checked(params, ['fileToken']), 'fileToken'), signal),
  'update-preparation.read': (host, params, signal) => {
    checked(params, []);
    return readUpdatePreparation(host, signal);
  },
  'update-preparation.schedule': (host, params, signal) =>
    scheduleUpdatePreparation(host, params, signal),
  'update-preparation.cancel': (host, params) => cancelUpdatePreparation(host, params),
};
