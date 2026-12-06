/** Webhook 区的显示模型：`automation.webhook.read` 的回执 → 编辑页能画的几格。 */

export type WebhookServerView =
  | { readonly status: 'listening'; readonly port: number }
  | { readonly status: 'port-in-use'; readonly port: number }
  | { readonly status: 'other' };

export interface WebhookRejectionView {
  readonly at: number;
  readonly reason: 'missing' | 'mismatch';
  readonly remote: string;
}

export interface WebhookView {
  readonly enabled: boolean;
  readonly port: number;
  readonly lan: boolean;
  readonly server: WebhookServerView;
  readonly lastCalledAt: number | null;
  readonly rejected: { readonly missing: number; readonly mismatch: number };
  readonly recent: readonly WebhookRejectionView[];
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

const countOf = (value: unknown): number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0;

function serverOf(value: unknown): WebhookServerView {
  const raw = recordOf(value);
  if (
    (raw.status === 'listening' || raw.status === 'port-in-use') &&
    typeof raw.port === 'number'
  ) {
    return { status: raw.status, port: raw.port };
  }
  return { status: 'other' };
}

function rejectionsOf(value: unknown): readonly WebhookRejectionView[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map(recordOf)
    .filter(
      (one) =>
        typeof one.at === 'number' &&
        (one.reason === 'missing' || one.reason === 'mismatch') &&
        typeof one.remote === 'string',
    )
    .map((one) => ({
      at: one.at as number,
      reason: one.reason as 'missing' | 'mismatch',
      remote: one.remote as string,
    }));
}

/** 认不出的回执整份不要（回 `undefined`），界面据此显示读取失败而不是一组假数。 */
export function webhookViewOf(value: unknown): WebhookView | undefined {
  const raw = recordOf(value);
  const settings = recordOf(raw.settings);
  const activity = recordOf(raw.activity);
  const rejected = recordOf(activity.rejected);
  if (typeof settings.port !== 'number' || typeof raw.enabled !== 'boolean') {
    return undefined;
  }
  return {
    enabled: raw.enabled,
    port: settings.port,
    lan: settings.lan === true,
    server: serverOf(raw.server),
    lastCalledAt: typeof activity.lastCalledAt === 'number' ? activity.lastCalledAt : null,
    rejected: { missing: countOf(rejected.missing), mismatch: countOf(rejected.mismatch) },
    recent: rejectionsOf(activity.recent),
  };
}

/** 请求地址永远写本机回环地址：局域网开关只放宽监听范围，地址仍给本机调用方用。 */
export function webhookUrlOf(port: number, taskId: string): string {
  return `http://127.0.0.1:${port}/hooks/${encodeURIComponent(taskId)}`;
}

/** 端口输入：1024–65535 的整数，其余一律不合法（不在界面上猜）。 */
export function webhookPortOf(text: string): number | undefined {
  if (!/^\d{4,5}$/u.test(text.trim())) {
    return undefined;
  }
  const port = Number(text.trim());
  return port >= 1024 && port <= 65535 ? port : undefined;
}
