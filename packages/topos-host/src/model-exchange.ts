import { randomUUID } from 'node:crypto';
import {
  currentModelProfile,
  mutateSystemConfig,
  readSystemConfig,
  selectModelProfile,
  upsertModelChannel,
  upsertModelProfile,
  type DocStore,
  type ModelProfileDoc,
} from '@topos/core';
import { decodeModelConfig, type ModelConfigExchange } from './model-exchange-codec.js';
import { digest, modelError, record, strings, text } from './model-management-values.js';
import {
  matchingChannel,
  previewExchangeItems,
  selectedExchange,
  importedName,
} from './model-exchange-plan.js';

interface ImportResult {
  readonly channelIds: readonly string[];
  readonly profileIds: readonly string[];
  readonly currentId: string | null;
}
interface Draft {
  readonly config: ModelConfigExchange;
  readonly snapshot: string;
  readonly expiresAt: number;
  readonly revalidate?: () => Promise<void>;
  confirming: boolean;
  result?: ImportResult;
}

/** 每个宿主实例、当前用户一份；不跨进程保存带秘密草稿。 */
export class ModelExchange {
  private readonly drafts = new Map<string, Draft>();
  constructor(
    private readonly docs: DocStore,
    readonly userId: string,
    private readonly now: () => number = Date.now,
    private readonly isActive: () => boolean = () => true,
  ) {}

  async preview(source: string, kind: 'file' | 'link', revalidate?: () => Promise<void>) {
    this.prune();
    if (this.drafts.size >= 128) {
      return modelError('MODEL_IMPORT_LIMIT', '待确认配置过多，请关闭部分预览后重试。');
    }
    const config = decodeModelConfig(source, kind);
    const draftId = randomUUID();
    const expiresAt = this.now() + 600000;
    const doc = (await readSystemConfig(this.docs)).models;
    const snapshot = digest(doc);
    this.requireActive();
    const items = previewExchangeItems(config, doc);
    this.drafts.set(draftId, {
      config,
      snapshot,
      expiresAt,
      confirming: false,
      ...(revalidate === undefined ? {} : { revalidate }),
    });
    return {
      draftId,
      expiresAt,
      items,
      defaultRequired:
        currentModelProfile(doc) === null &&
        items.some((one) => one.profiles.some((profile) => profile.canBeDefault)),
    };
  }

  cancel(draftId: string): boolean {
    this.prune();
    const draft = this.drafts.get(draftId);
    if (draft?.confirming === true) {
      return modelError('MODEL_IMPORT_BUSY', '配置正在保存，请等待保存结果。');
    }
    return this.drafts.delete(draftId);
  }

  async confirm(draftId: string, options: Record<string, unknown>): Promise<ImportResult> {
    this.prune();
    const draft = this.drafts.get(draftId);
    if (draft === undefined) {
      return modelError('MODEL_IMPORT_EXPIRED', '配置预览已失效，请重新读取并确认。');
    }
    if (draft.result !== undefined) {
      return draft.result;
    }
    if (draft.confirming) {
      return modelError('MODEL_IMPORT_BUSY', '配置正在保存，请等待保存结果。');
    }
    const selected = selectedExchange(draft.config, options);
    const secrets = Object.keys(selected.credentials).length > 0;
    if (secrets && options.includeCredentials !== true) {
      return modelError(
        'MODEL_SECRET_CONFIRMATION_REQUIRED',
        '配置包含认证凭据，请单独确认后导入。',
      );
    }
    draft.confirming = true;
    try {
      await draft.revalidate?.();
      if (draft.expiresAt <= this.now()) {
        return modelError('MODEL_IMPORT_EXPIRED', '配置预览已过期，请重新读取。');
      }
      const result = await mutateSystemConfig(this.docs, (current) => {
        this.requireActive();
        if (digest(current.models) !== draft.snapshot) {
          return modelError('MODEL_IMPORT_CONFLICT', '模型配置已变化，请重新预览后确认。');
        }
        const changed = materialize(selected, current.models, options);
        return { config: { ...current, models: changed.doc }, result: changed.result };
      });
      // 成功后只保留无秘密回执，清除原配置与重读闭包。
      this.drafts.set(draftId, {
        config: {
          format: 'topos-model-config',
          version: { major: 1, minor: 0 },
          channels: [],
          profiles: [],
          credentials: {},
        },
        snapshot: '',
        expiresAt: draft.expiresAt,
        confirming: false,
        result,
      });
      return result;
    } finally {
      draft.confirming = false;
    }
  }

  private prune() {
    this.requireActive();
    for (const [id, draft] of this.drafts) {
      if (!draft.confirming && draft.expiresAt <= this.now()) {
        this.drafts.delete(id);
      }
    }
  }

  private requireActive() {
    if (!this.isActive()) {
      this.drafts.clear();
      modelError('MODEL_IMPORT_EXPIRED', '宿主已关闭，请重新打开应用后读取配置。');
    }
  }
}

function materialize(
  config: ModelConfigExchange,
  initial: ModelProfileDoc,
  options: Record<string, unknown>,
) {
  let doc = initial;
  const channels = new Map<string, string>();
  for (const incoming of config.channels) {
    const secret = config.credentials[incoming.exportId];
    const existing = matchingChannel(doc, incoming, secret);
    const id = existing?.id ?? randomUUID();
    if (existing === undefined) {
      doc = upsertModelChannel(
        doc,
        {
          id,
          displayName: importedName(
            options.channelNames,
            incoming.exportId,
            incoming.displayName,
            doc.channels.map((one) => one.displayName),
          ),
          protocol: incoming.protocol,
          baseUrl: incoming.baseUrl,
          auth: incoming.auth,
          ...(incoming.credentialHeader === undefined
            ? {}
            : { credentialHeader: incoming.credentialHeader }),
          ...(incoming.providerId === undefined ? {} : { providerId: incoming.providerId }),
        },
        secret,
      );
    }
    channels.set(incoming.exportId, id);
  }
  const profiles = new Map<string, string>();
  for (const incoming of config.profiles) {
    const { exportId, channelRef, ...profile } = incoming;
    const channelId = channels.get(channelRef)!;
    const existing = doc.profiles.find(
      (one) => one.channelId === channelId && equivalentProfile(one, { ...profile, channelId }),
    );
    const id = existing?.id ?? randomUUID();
    if (existing === undefined) {
      const displayName = importedName(
        options.profileNames,
        exportId,
        profile.displayName,
        doc.profiles.filter((one) => one.channelId === channelId).map((one) => one.displayName),
      );
      doc = upsertModelProfile(doc, { ...profile, id, channelId, displayName });
    }
    profiles.set(exportId, id);
  }
  if (options.defaultProfileRef !== undefined && currentModelProfile(initial) === null) {
    const id = profiles.get(text(options.defaultProfileRef));
    const selected = id === undefined ? null : selectModelProfile(doc, id);
    if (selected === null) {
      return modelError('MODEL_INCOMPATIBLE', '指定的默认模型不可用，请补充认证或选择兼容模型。');
    }
    doc = selected;
  } else if (
    currentModelProfile(initial) === null &&
    doc.profiles.some((one) => selectModelProfile(doc, one.id) !== null)
  ) {
    return modelError('MODEL_DEFAULT_REQUIRED', '请明确选择一个默认对话模型后再导入。');
  }
  return {
    doc,
    result: {
      channelIds: [...new Set(channels.values())],
      profileIds: [...new Set(profiles.values())],
      currentId: doc.currentId,
    },
  };
}

function equivalentProfile(
  left: ModelProfileDoc['profiles'][number],
  right: ModelProfileDoc['profiles'][number],
) {
  const projection = (one: ModelProfileDoc['profiles'][number]) => ({
    channelId: one.channelId,
    displayName: one.displayName,
    remoteModelId: one.remoteModelId,
    purpose: one.purpose,
    inputModalities: one.inputModalities,
    outputModalities: one.outputModalities,
    defaults: one.defaults,
    thinking: one.thinking,
    contextWindow: one.contextWindow,
    rpmLimit: one.rpmLimit,
    usageScope: one.usageScope,
  });
  return JSON.stringify(projection(left)) === JSON.stringify(projection(right));
}

export function exportModelConfig(doc: ModelProfileDoc, selection: Record<string, unknown> = {}) {
  const selected =
    selection.channelIds === undefined ? undefined : strings(selection.channelIds, 50);
  const selectedProfiles =
    selection.profileIds === undefined ? undefined : strings(selection.profileIds);
  if (
    (selection.includeProfiles !== undefined && typeof selection.includeProfiles !== 'boolean') ||
    (selection.includeParameters !== undefined && typeof selection.includeParameters !== 'boolean')
  ) {
    return modelError('INVALID_PARAMS', '导出范围无效，请重新选择来源。');
  }
  const channels = doc.channels.filter(
    (one) =>
      one.protocol !== 'local-client' && (selected === undefined || selected.includes(one.id)),
  );
  const channelIds = new Set(channels.map((one) => one.id));
  const profiles =
    selection.includeProfiles === false
      ? []
      : doc.profiles.filter(
          (one) =>
            channelIds.has(one.channelId) &&
            (selectedProfiles === undefined || selectedProfiles.includes(one.id)),
        );
  const config = {
    format: 'topos-model-config',
    version: { major: 1, minor: 0 },
    channels: channels.map(({ id, ...one }) => ({ ...one, exportId: id })),
    profiles: profiles.map((one) => ({
      exportId: one.id,
      channelRef: one.channelId,
      displayName: one.displayName,
      remoteModelId: one.remoteModelId,
      purpose: one.purpose,
      inputModalities: one.inputModalities,
      outputModalities: one.outputModalities,
      defaults: selection.includeParameters === false ? { purpose: one.purpose } : one.defaults,
      ...(selection.includeParameters === false
        ? {}
        : {
            thinking: one.thinking,
            contextWindow: one.contextWindow,
            rpmLimit: one.rpmLimit,
            usageScope: one.usageScope,
          }),
    })),
  };
  // 复用白名单校验，不让地址查询或未知参数变成秘密导出旁路。
  decodeModelConfig(JSON.stringify(config), 'file');
  return config;
}

export function modelConfigLink(
  doc: ModelProfileDoc,
  options: Record<string, unknown> = {},
): string {
  const config = exportModelConfig(doc, record(options));
  const json = JSON.stringify(config);
  if (Buffer.byteLength(json) > 24576) {
    return modelError('MODEL_EXPORT_LIMIT', '模型配置过大，请改用文件导出。');
  }
  return `topos://provider/import?v=1&data=${Buffer.from(json).toString('base64url')}`;
}
