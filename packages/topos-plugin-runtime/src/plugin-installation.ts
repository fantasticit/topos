import { createHash, randomUUID } from 'node:crypto';
import { lstat, readFile, realpath, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import type { DocStore } from '@topos/core';
import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';
import { inspectLocalPlugin, type LocalPluginInspection } from './local-plugin-inspection.js';
import { loadLocalPluginCandidates } from './local-plugin-loader.js';
import { copyPluginPackage } from './plugin-package-files.js';
import { satisfiesSemver } from './semver.js';
import { extractPortablePackage } from './portable-package.js';
import { installationTargetExists } from './plugin-install-recovery.js';
import {
  ensureInstallationRoot,
  installationPaths,
  PluginInstallationError,
  readInstallationRecords,
  syncPluginDirectory,
  withPluginInstallationLock,
  writeInstallationRecord,
  type PluginInstallationRecord,
} from './plugin-install-store.js';

export interface PluginInstallationPreview {
  readonly candidateId: string;
  readonly pluginId: string;
  readonly generation: number;
  readonly confirmationToken: string;
  readonly title: string;
  readonly version: string;
  readonly digest: string;
  readonly scope: 'data-home';
  readonly source: 'local';
  readonly action: 'install' | 'upgrade' | 'uninstall';
  readonly defaultEnabled: boolean;
  readonly effect: 'restart-required';
  readonly canInstall: boolean;
  readonly issues: readonly string[];
  readonly optionalIssues: readonly string[];
  readonly dependencies: ToposPluginManifest['capability']['dependencies'];
  readonly declarations: {
    readonly tools: number;
    readonly controls: number;
    readonly surfaces: readonly { readonly title: string; readonly slot: string }[];
  };
}

export interface PluginInstallationReceipt {
  readonly operationId: string;
  readonly pluginId: string;
  readonly phase: PluginInstallationRecord['phase'];
  readonly title: string;
  readonly version: string;
  readonly digest: string;
  readonly activation: 'restart-required';
  readonly source: 'local';
  readonly installedAt?: number;
}

export interface PluginInstallationOptions {
  readonly root: string;
  readonly docs: DocStore;
  readonly reserved: () => readonly ToposPluginManifest[];
}

interface Candidate {
  record: PluginInstallationRecord;
  cancelRequested: boolean;
  readonly inspection: LocalPluginInspection;
  readonly preview: PluginInstallationPreview;
}

function validateDependents(
  action: 'upgrade' | 'uninstall' | undefined,
  identity: string,
  manifests: readonly ToposPluginManifest[],
  version: string,
) {
  if (
    action === 'uninstall' &&
    manifests.some(
      (item) =>
        item.id !== identity &&
        item.capability.dependencies.some(
          (dependency) => dependency.id === identity && dependency.required,
        ),
    )
  ) {
    throw new PluginInstallationError('PLUGIN_INSTALL_REQUIRED_DEPENDENCY');
  }
  if (
    action === 'upgrade' &&
    manifests.some(
      (item) =>
        item.id !== identity &&
        item.capability.dependencies.some(
          (dependency) =>
            dependency.required &&
            dependency.id === identity &&
            !satisfiesSemver(version, dependency.range),
        ),
    )
  ) {
    throw new PluginInstallationError('PLUGIN_INSTALL_DEPENDENTS_INCOMPATIBLE');
  }
}

function receipt(record: PluginInstallationRecord): PluginInstallationReceipt {
  return {
    operationId: record.operationId,
    pluginId: record.pluginId,
    phase: record.phase,
    title: record.title,
    version: record.version,
    digest: record.digest,
    activation: 'restart-required',
    source: record.source,
    ...(record.installedAt === undefined ? {} : { installedAt: record.installedAt }),
  };
}

export function createPluginInstallationService(options: PluginInstallationOptions) {
  return new PluginInstallationService(options);
}

class PluginInstallationService {
  private readonly candidates = new Map<string, Candidate>();
  constructor(private readonly options: PluginInstallationOptions) {}

  async inspect(
    ownerUserId: string,
    source: string,
    signal?: AbortSignal,
    action?: 'upgrade' | 'uninstall',
  ): Promise<PluginInstallationPreview> {
    return withPluginInstallationLock(this.options.docs, async () => {
      signal?.throwIfAborted();
      if (this.candidates.size >= 128) {
        throw new PluginInstallationError('PLUGIN_INSTALL_CANDIDATE_LIMIT');
      }
      await ensureInstallationRoot(this.options.root);
      const resolvedSource = await realpath(source);
      const resolvedRoot = await realpath(this.options.root);
      if (
        !path.isAbsolute(source) ||
        resolvedRoot === resolvedSource ||
        resolvedRoot.startsWith(`${resolvedSource}${path.sep}`)
      ) {
        throw new PluginInstallationError('PLUGIN_INSTALL_SOURCE_INVALID');
      }
      await readInstallationRecords(this.options.docs);
      const operationId = randomUUID();
      let record: PluginInstallationRecord = {
        schemaVersion: 1,
        operationId,
        ownerUserId,
        source: 'local',
        phase: 'inspecting',
        pluginId: '',
        title: '',
        version: '',
        digest: '',
        directoryRevision: '',
        createdAt: Date.now(),
      };
      await writeInstallationRecord(this.options.docs, record);
      const paths = installationPaths(this.options.root, record);
      try {
        if ((await lstat(source)).isFile()) {
          await extractPortablePackage(source, paths.staging, signal);
        } else {
          await copyPluginPackage(source, paths.staging, signal);
        }
        const inventory = await this.inventory();
        const identity = parseToposPluginManifest(
          await readFile(path.join(paths.staging, 'package.json'), 'utf8'),
        ).id;
        const previous =
          action === undefined
            ? undefined
            : (await readInstallationRecords(this.options.docs)).find(
                (item) => item.phase === 'committed' && item.pluginId === identity,
              );
        if (
          action !== undefined &&
          (previous === undefined || previous.ownerUserId !== ownerUserId)
        ) {
          throw new PluginInstallationError('PLUGIN_INSTALL_OWNER_MISMATCH');
        }
        const inspection = await inspectLocalPlugin(
          paths.staging,
          inventory.manifests.filter((item) => action === undefined || item.id !== identity),
          signal,
        );
        validateDependents(action, identity, inventory.manifests, inspection.manifest.version);
        record = {
          ...record,
          phase: 'preview-ready',
          ...(action && previous
            ? { action, previousOperationId: previous.operationId, previousDigest: previous.digest }
            : {}),
          pluginId: inspection.manifest.id,
          title: inspection.manifest.capability.title,
          version: inspection.manifest.version,
          digest: inspection.digest,
          directoryRevision: inventory.revision,
        };
        await writeInstallationRecord(this.options.docs, record);
        const preview = this.preview(record, inspection);
        signal?.throwIfAborted();
        this.candidates.set(operationId, { record, inspection, preview, cancelRequested: false });
        signal?.addEventListener(
          'abort',
          () => {
            void this.cancel(ownerUserId, operationId).catch(() => undefined);
          },
          { once: true },
        );
        return preview;
      } catch (error) {
        await rm(paths.staging, { recursive: true, force: true });
        await writeInstallationRecord(this.options.docs, { ...record, phase: 'rejected' });
        throw error;
      }
    });
  }

  async confirm(
    ownerUserId: string,
    preview: Pick<PluginInstallationPreview, 'candidateId' | 'generation' | 'confirmationToken'>,
  ): Promise<PluginInstallationReceipt> {
    const candidate = this.requireCandidate(ownerUserId, preview.candidateId);
    if (
      candidate.preview.confirmationToken !== preview.confirmationToken ||
      candidate.preview.generation !== preview.generation
    ) {
      throw new PluginInstallationError('PLUGIN_INSTALL_CONFIRMATION_INVALID');
    }
    return withPluginInstallationLock(this.options.docs, async () => {
      await ensureInstallationRoot(this.options.root);
      await this.refreshRecord(candidate);
      if (candidate.record.phase === 'committed' || candidate.record.phase === 'queued') {
        return receipt(candidate.record);
      }
      if (candidate.record.phase !== 'preview-ready' || !candidate.preview.canInstall) {
        throw new PluginInstallationError('PLUGIN_INSTALL_NOT_READY');
      }
      const inventory = await this.inventory();
      const paths = installationPaths(this.options.root, candidate.record);
      const current = await inspectLocalPlugin(
        paths.staging,
        inventory.manifests.filter(
          (item) => candidate.record.action === undefined || item.id !== candidate.record.pluginId,
        ),
      );
      if (
        inventory.revision !== candidate.record.directoryRevision ||
        current.digest !== candidate.record.digest ||
        current.blockingIssues.length > 0 ||
        (candidate.record.action === undefined && (await installationTargetExists(paths.target)))
      ) {
        throw new PluginInstallationError('PLUGIN_INSTALL_CANDIDATE_CHANGED');
      }
      if (candidate.cancelRequested) {
        await this.cancelCandidate(candidate);
        throw new PluginInstallationError('PLUGIN_INSTALL_CANCELLED');
      }
      if (candidate.record.action !== undefined) {
        if (
          (await readInstallationRecords(this.options.docs)).some(
            (item) =>
              item.pluginId === candidate.record.pluginId &&
              item.operationId !== candidate.record.operationId &&
              ['queued', 'prepared'].includes(item.phase),
          )
        ) {
          throw new PluginInstallationError('PLUGIN_MUTATION_PENDING');
        }
        candidate.record = { ...candidate.record, phase: 'queued', confirmedAt: Date.now() };
        await writeInstallationRecord(this.options.docs, candidate.record);
        return receipt(candidate.record);
      }
      candidate.record = { ...candidate.record, phase: 'prepared', confirmedAt: Date.now() };
      await writeInstallationRecord(this.options.docs, candidate.record);
      // 发布后任何错误均保留 prepared，下一次发现前由恢复器决定回退；不猜测部分成功。
      await syncPluginDirectory(paths.staging);
      await rename(paths.staging, paths.target);
      await syncPluginDirectory(this.options.root);
      const committed = {
        ...candidate.record,
        phase: 'committed' as const,
        installedAt: Date.now(),
      };
      await writeInstallationRecord(this.options.docs, committed);
      candidate.record = committed;
      return receipt(committed);
    });
  }

  async cancel(ownerUserId: string, operationId: string): Promise<PluginInstallationReceipt> {
    if (!this.candidates.has(operationId)) {
      return withPluginInstallationLock(this.options.docs, async () => {
        const record = (await readInstallationRecords(this.options.docs)).find(
          (item) => item.operationId === operationId && item.ownerUserId === ownerUserId,
        );
        if (record?.phase !== 'queued') {
          throw new PluginInstallationError('PLUGIN_INSTALL_CANDIDATE_UNAVAILABLE');
        }
        await rm(installationPaths(this.options.root, record).staging, {
          recursive: true,
          force: true,
        });
        const cancelled = { ...record, phase: 'cancelled' as const };
        await writeInstallationRecord(this.options.docs, cancelled);
        return receipt(cancelled);
      });
    }
    const candidate = this.requireCandidate(ownerUserId, operationId);
    candidate.cancelRequested = ['preview-ready', 'queued'].includes(candidate.record.phase);
    return withPluginInstallationLock(this.options.docs, async () => {
      await ensureInstallationRoot(this.options.root);
      await this.refreshRecord(candidate);
      if (!['preview-ready', 'queued'].includes(candidate.record.phase)) {
        return receipt(candidate.record);
      }
      return this.cancelCandidate(candidate);
    });
  }

  async inspectRemoval(ownerUserId: string, pluginId: string): Promise<PluginInstallationPreview> {
    const previous = (await readInstallationRecords(this.options.docs)).find(
      (item) =>
        item.pluginId === pluginId &&
        item.phase === 'committed' &&
        item.ownerUserId === ownerUserId,
    );
    if (previous === undefined) {
      throw new PluginInstallationError('PLUGIN_INSTALL_OWNER_MISMATCH');
    }
    return this.inspect(
      ownerUserId,
      installationPaths(this.options.root, previous).target,
      undefined,
      'uninstall',
    );
  }

  async inspectRestore(
    ownerUserId: string,
    operationId: string,
  ): Promise<PluginInstallationPreview> {
    const record = (await readInstallationRecords(this.options.docs)).find(
      (item) =>
        item.operationId === operationId &&
        item.ownerUserId === ownerUserId &&
        item.action !== undefined &&
        ['committed', 'removed'].includes(item.phase),
    );
    if (record === undefined) {
      throw new PluginInstallationError('PLUGIN_INSTALL_CANDIDATE_UNAVAILABLE');
    }
    const target = installationPaths(this.options.root, record);
    return this.inspect(
      ownerUserId,
      target.quarantine,
      undefined,
      (await installationTargetExists(target.target)) ? 'upgrade' : undefined,
    );
  }

  private async refreshRecord(candidate: Candidate): Promise<void> {
    const persisted = (await readInstallationRecords(this.options.docs)).find(
      (record) => record.operationId === candidate.record.operationId,
    );
    if (
      persisted === undefined ||
      persisted.ownerUserId !== candidate.record.ownerUserId ||
      persisted.digest !== candidate.record.digest
    ) {
      throw new PluginInstallationError('PLUGIN_INSTALL_RECORD_CHANGED');
    }
    candidate.record = persisted;
  }

  async inspectionForDraft(ownerUserId: string, candidateId: string) {
    const candidate = this.requireCandidate(ownerUserId, candidateId);
    return withPluginInstallationLock(this.options.docs, async () => {
      if (candidate.record.phase !== 'preview-ready' || !candidate.preview.canInstall) {
        throw new PluginInstallationError('PLUGIN_INSTALL_NOT_READY');
      }
      const checked = await inspectLocalPlugin(
        installationPaths(this.options.root, candidate.record).staging,
        (await this.inventory()).manifests,
      );
      if (checked.digest !== candidate.record.digest || checked.blockingIssues.length !== 0) {
        throw new PluginInstallationError('PLUGIN_INSTALL_CANDIDATE_CHANGED');
      }
      return {
        name: checked.manifest.capability.title,
        version: checked.manifest.version,
        digest: checked.digest,
        checkedAt: Date.now(),
      };
    });
  }

  private async cancelCandidate(candidate: Candidate): Promise<PluginInstallationReceipt> {
    await rm(installationPaths(this.options.root, candidate.record).staging, {
      recursive: true,
      force: true,
    });
    candidate.record = { ...candidate.record, phase: 'cancelled' };
    await writeInstallationRecord(this.options.docs, candidate.record);
    return receipt(candidate.record);
  }

  async list(ownerUserId: string): Promise<PluginInstallationReceipt[]> {
    return (await readInstallationRecords(this.options.docs))
      .filter((record) => record.ownerUserId === ownerUserId)
      .map(receipt);
  }

  private requireCandidate(owner: string, id: string): Candidate {
    const candidate = this.candidates.get(id);
    if (candidate === undefined || candidate.record.ownerUserId !== owner) {
      throw new PluginInstallationError('PLUGIN_INSTALL_CANDIDATE_UNAVAILABLE');
    }
    return candidate;
  }

  private async inventory() {
    const reserved = this.options.reserved();
    const local = await loadLocalPluginCandidates(this.options.root, reserved);
    if (local.rejected.length > 0) {
      throw new PluginInstallationError('PLUGIN_INSTALL_DIRECTORY_INVALID');
    }
    const manifests = [...reserved, ...local.candidates.map((one) => one.manifest)];
    const revision = createHash('sha256')
      .update(JSON.stringify([manifests, local.candidates.map((one) => one.digest)]))
      .digest('hex');
    return { manifests, revision };
  }

  private preview(
    record: PluginInstallationRecord,
    inspection: LocalPluginInspection,
  ): PluginInstallationPreview {
    return {
      candidateId: record.operationId,
      action: record.action ?? 'install',
      pluginId: record.pluginId,
      generation: 1,
      confirmationToken: randomUUID(),
      title: record.title,
      version: record.version,
      digest: record.digest,
      scope: 'data-home',
      source: 'local',
      defaultEnabled: inspection.manifest.capability.defaultEnabled,
      effect: 'restart-required',
      canInstall: inspection.blockingIssues.length === 0,
      issues: inspection.blockingIssues,
      optionalIssues: inspection.optionalIssues,
      dependencies: inspection.manifest.capability.dependencies,
      declarations: {
        tools: inspection.manifest.declares.tools.length,
        controls: inspection.manifest.declares.controls.length,
        surfaces: inspection.manifest.declares.surfaces.map(({ title, slot }) => ({ title, slot })),
      },
    };
  }
}
