import { ControlError } from '@topos/core/plugin-control';
import { scopedDocuments, type PluginControlContext } from '@topos/plugin-node-api';

import { newWebhookSecret, type WebhookRejectReason } from './auth.js';

/**
 * 借用清单已登记的本机配置命名空间（`declares.storage` 至多四项，已满）。文档名统一带
 * `hook-` 前缀，与同一命名空间里的模板（`template-`）和事件草稿（`webhook-`）互不相撞。
 */
export const WEBHOOK_DATA_DIR = 'automation-configuration';
const DOC_PREFIX = 'hook-';
export const DEFAULT_WEBHOOK_PORT = 47310;
/** 点开拒绝明细时最多列这么多条；累计数不受它限制。 */
const RECENT_LIMIT = 20;

export interface WebhookSettings {
  readonly port: number;
  /** 允许局域网内其他设备访问；缺省关，只监听 127.0.0.1。 */
  readonly lan: boolean;
}

export interface WebhookRejection {
  readonly at: number;
  readonly reason: WebhookRejectReason;
  readonly remote: string;
}

export interface WebhookActivity {
  readonly lastCalledAt: number | null;
  readonly rejected: { readonly missing: number; readonly mismatch: number };
  readonly recent: readonly WebhookRejection[];
}

const EMPTY_ACTIVITY: WebhookActivity = {
  lastCalledAt: null,
  rejected: { missing: 0, mismatch: 0 },
  recent: [],
};

type Value = WebhookSettings | { readonly secret: string } | WebhookActivity;

export function isValidWebhookPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1024 && value <= 65535;
}

function settingsOf(value: unknown): WebhookSettings {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return {
    port: isValidWebhookPort(raw.port) ? raw.port : DEFAULT_WEBHOOK_PORT,
    lan: raw.lan === true,
  };
}

function activityOf(value: unknown): WebhookActivity {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const rejected = (raw.rejected ?? {}) as Record<string, unknown>;
  const count = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : 0);
  return {
    lastCalledAt: typeof raw.lastCalledAt === 'number' ? raw.lastCalledAt : null,
    rejected: { missing: count(rejected.missing), mismatch: count(rejected.mismatch) },
    recent: Array.isArray(raw.recent)
      ? (raw.recent as WebhookRejection[]).slice(-RECENT_LIMIT)
      : [],
  };
}

/**
 * Webhook 的设置、密钥与调用记录。三者分文件：请求处理只写调用记录，界面只写设置与密钥，
 * 两边不会为同一份文档的修订号互相冲突。
 *
 * 密钥放在插件自有的用户数据目录，不进任务文档：任务文档会经工具与列表回给模型和界面，
 * 密钥只经专门的控制方法取得。后台服务拿不到系统钥匙串端口，而 GitHub 签名校验需要原文，
 * 所以这里存原文而不是摘要。
 */
export function webhookStore(context: Pick<PluginControlContext, 'runtime' | 'userId'>) {
  const scoped = scopedDocuments<Value>(context as PluginControlContext, WEBHOOK_DATA_DIR);
  const docs = {
    read: (id: string) => scoped.read(`${DOC_PREFIX}${id}`),
    write: (id: string, revision: number, value: Value) =>
      scoped.write(`${DOC_PREFIX}${id}`, revision, value),
  };
  const update = async <T extends Value>(
    id: string,
    parse: (value: unknown) => T,
    change: (current: T) => T,
  ): Promise<T> => {
    for (let attempt = 0; ; attempt += 1) {
      const before = await docs.read(id);
      const next = change(parse(before?.value));
      try {
        await docs.write(id, before?.revision ?? 0, next);
        return next;
      } catch (error) {
        if (
          !(error instanceof ControlError) ||
          error.code !== 'REVISION_CONFLICT' ||
          attempt >= 3
        ) {
          throw error;
        }
      }
    }
  };
  return {
    async settings(): Promise<WebhookSettings> {
      return settingsOf((await docs.read('settings'))?.value);
    },
    async saveSettings(settings: WebhookSettings): Promise<WebhookSettings> {
      if (!isValidWebhookPort(settings.port)) {
        throw new ControlError('INVALID_PARAMS', '端口无效。');
      }
      return update('settings', settingsOf, () => ({ port: settings.port, lan: settings.lan }));
    },
    /** 读密钥；`create` 为真且还没有时现生成一份。 */
    async secret(taskId: string, create: boolean): Promise<string | null> {
      const found = (await docs.read(`secret-${taskId}`))?.value as
        { secret?: unknown } | undefined;
      if (typeof found?.secret === 'string' && found.secret !== '') {
        return found.secret;
      }
      if (!create) {
        return null;
      }
      const made = await update(
        `secret-${taskId}`,
        (value) => ({
          secret:
            typeof (value as { secret?: unknown })?.secret === 'string'
              ? (value as { secret: string }).secret
              : '',
        }),
        (current) => (current.secret === '' ? { secret: newWebhookSecret() } : current),
      );
      return made.secret;
    },
    /** 换一份新密钥，旧密钥自此不再通过；拒绝累计同时清零（旧调用方的拒绝不再有参考价值）。 */
    async resetSecret(taskId: string): Promise<string> {
      const made = await update(
        `secret-${taskId}`,
        () => ({ secret: '' }),
        () => ({ secret: newWebhookSecret() }),
      );
      await update(`activity-${taskId}`, activityOf, (current) => ({
        ...current,
        rejected: { missing: 0, mismatch: 0 },
        recent: [],
      }));
      return made.secret;
    },
    async activity(taskId: string): Promise<WebhookActivity> {
      return activityOf((await docs.read(`activity-${taskId}`))?.value ?? EMPTY_ACTIVITY);
    },
    async recordCall(taskId: string, at: number): Promise<void> {
      await update(`activity-${taskId}`, activityOf, (current) => ({
        ...current,
        lastCalledAt: at,
      }));
    },
    async recordRejection(taskId: string, rejection: WebhookRejection): Promise<void> {
      await update(`activity-${taskId}`, activityOf, (current) => ({
        ...current,
        rejected: {
          ...current.rejected,
          [rejection.reason]: current.rejected[rejection.reason] + 1,
        },
        recent: [...current.recent, rejection].slice(-RECENT_LIMIT),
      }));
    },
  };
}

export type WebhookStore = ReturnType<typeof webhookStore>;
