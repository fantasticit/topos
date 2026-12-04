import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { SurfacePlatformRequest } from '@topos/plugin-contract';

import { AppModal } from '@/shared/ui/AppOverlay.js';

type GrantRequest = Extract<
  SurfacePlatformRequest,
  { readonly capability: 'process-grants.authorize' }
>['input']['requests'][number];

interface GrantOffer {
  readonly path: string;
  readonly sha256: string;
  /** `entry`：授权认程序路径，不展示文件摘要。缺省按内容绑定（展示摘要）。 */
  readonly binding?: 'content' | 'entry';
  readonly cwdKinds: readonly string[];
  readonly network: boolean;
  readonly alreadyGranted: boolean;
}

interface GrantPreview {
  readonly token: string;
  readonly offers: readonly GrantOffer[];
}

interface GrantBridge {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

interface Prompt {
  readonly preview: GrantPreview;
  readonly resolve: (authorized: boolean) => void;
  readonly label: string;
  readonly error?: string | undefined;
}

function grantPreviewOf(value: unknown): GrantPreview {
  if (typeof value !== 'object' || value === null) {
    throw new Error('无法读取程序授权信息。请重新检查。');
  }
  const result = value as Record<string, unknown>;
  if (
    typeof result.token !== 'string' ||
    !Array.isArray(result.offers) ||
    result.offers.length === 0 ||
    result.offers.some((offer: unknown) => {
      if (typeof offer !== 'object' || offer === null) {
        return true;
      }
      const row = offer as Record<string, unknown>;
      return (
        typeof row.path !== 'string' ||
        typeof row.sha256 !== 'string' ||
        !Array.isArray(row.cwdKinds) ||
        typeof row.network !== 'boolean' ||
        typeof row.alreadyGranted !== 'boolean'
      );
    })
  ) {
    throw new Error('程序授权信息不完整。请重新检查。');
  }
  return result as unknown as GrantPreview;
}

function displayOffers(offers: readonly GrantOffer[]): readonly GrantOffer[] {
  const unique = new Map<string, GrantOffer>();
  for (const offer of offers) {
    const key = `${offer.path}\0${offer.sha256}`;
    const previous = unique.get(key);
    unique.set(
      key,
      previous === undefined
        ? offer
        : {
            ...offer,
            cwdKinds: [...new Set([...previous.cwdKinds, ...offer.cwdKinds])],
            network: previous.network || offer.network,
            alreadyGranted: previous.alreadyGranted && offer.alreadyGranted,
          },
    );
  }
  return [...unique.values()];
}

/** 宿主确认弹窗只认当前 surface 的插件身份，确认前只读预览，不写持久授权。 */
export function useProcessGrantPrompt(
  bridge: GrantBridge | undefined,
  pluginId: string,
  active: boolean,
): {
  readonly authorize: (requests: readonly GrantRequest[]) => Promise<boolean>;
  readonly dialog: ReactNode;
} {
  const [prompt, setPrompt] = useState<Prompt>();
  const [busy, setBusy] = useState(false);
  const showConfirming = useWaitIndicator(busy);
  const current = useRef<Prompt | undefined>(undefined);
  const requesting = useRef(false);
  const activeRef = useRef(active);
  const epoch = useRef(0);
  activeRef.current = active;

  useEffect(
    () => () => {
      epoch.current += 1;
      if (current.current?.preview.token) {
        void bridge
          ?.call('plugin.process-grants.cancel', { token: current.current.preview.token })
          .catch(() => undefined);
      }
      current.current?.resolve(false);
      current.current = undefined;
    },
    [bridge, pluginId],
  );

  useEffect(() => {
    if (!active) {
      epoch.current += 1;
      if (current.current?.preview.token) {
        void bridge
          ?.call('plugin.process-grants.cancel', { token: current.current.preview.token })
          .catch(() => undefined);
      }
      current.current?.resolve(false);
      current.current = undefined;
      setPrompt(undefined);
    }
  }, [active, bridge]);

  const authorize = useCallback(
    async (requests: readonly GrantRequest[]): Promise<boolean> => {
      if (
        bridge === undefined ||
        !activeRef.current ||
        requesting.current ||
        current.current !== undefined
      ) {
        throw new Error('本机程序授权当前不可用。请稍后重试。');
      }
      requesting.current = true;
      try {
        const requestedAt = epoch.current;
        const preview = grantPreviewOf(
          await bridge.call('plugin.process-grants.preview', {
            pluginId,
            requests: [...requests],
          }),
        );
        if (!activeRef.current || requestedAt !== epoch.current) {
          if (preview.token) {
            await bridge.call('plugin.process-grants.cancel', { token: preview.token });
          }
          return false;
        }
        if (preview.offers.every((offer) => offer.alreadyGranted)) {
          return true;
        }
        return await new Promise<boolean>((resolve) => {
          const next = { preview, resolve, label: '授权本机程序' };
          current.current = next;
          setPrompt(next);
        });
      } finally {
        requesting.current = false;
      }
    },
    [bridge, pluginId],
  );

  const cancel = () => {
    if (busy) {
      return;
    }
    if (current.current?.preview.token) {
      void bridge
        ?.call('plugin.process-grants.cancel', { token: current.current.preview.token })
        .catch(() => undefined);
    }
    current.current?.resolve(false);
    current.current = undefined;
    setPrompt(undefined);
  };
  const confirm = async () => {
    if (busy || bridge === undefined || prompt === undefined) {
      return;
    }
    if (prompt.error !== undefined) {
      cancel();
      return;
    }
    setBusy(true);
    try {
      await bridge.call('plugin.process-grants.confirm', { token: prompt.preview.token });
      prompt.resolve(true);
      current.current = undefined;
      setPrompt(undefined);
    } catch (error) {
      setPrompt({
        ...prompt,
        error: error instanceof Error ? error.message : '授权未能保存。请重新检查。',
      });
    } finally {
      setBusy(false);
    }
  };

  const taskGrant = prompt?.preview.offers.some((offer) => offer.cwdKinds.includes('workspace'));
  // 全部按程序路径授权时，引导句与底部说明换成路径口径；有一项仍认文件内容就保持原样。
  const pathOnly =
    prompt !== undefined && prompt.preview.offers.every((offer) => offer.binding === 'entry');
  let confirmLabel = taskGrant ? '授权运行' : '授权并检查';
  if (prompt?.error) {
    confirmLabel = '关闭';
  }
  const dialog = (
    <AppModal
      open={active && prompt !== undefined}
      title={prompt?.label}
      okText={confirmLabel}
      cancelText="取消"
      confirmLoading={showConfirming}
      okButtonProps={{ 'aria-busy': busy, 'aria-disabled': busy }}
      cancelButtonProps={{ disabled: busy }}
      onCancel={cancel}
      onOk={() => void confirm()}
      destroyOnHidden
      width={680}
    >
      <p>
        {taskGrant ? '应用将使用以下本机程序执行任务。' : '应用将使用以下本机程序检查状态。'}
        {pathOnly ? '请核对程序路径。' : '请核对程序路径与文件摘要。'}
      </p>
      {displayOffers(prompt?.preview.offers ?? []).map((offer) => (
        <dl key={`${offer.path}:${offer.sha256}`}>
          <dt>程序路径</dt>
          <dd style={{ overflowWrap: 'anywhere' }}>{offer.path}</dd>
          {offer.binding === 'entry' ? null : (
            <>
              <dt>SHA-256</dt>
              <dd style={{ overflowWrap: 'anywhere' }}>{offer.sha256.slice(7)}</dd>
            </>
          )}
          <dt>允许的范围</dt>
          <dd>
            {offer.cwdKinds.includes('workspace') ? '可在工作区运行' : '仅在用户目录运行'}；
            {offer.network ? '可访问网络' : '不请求网络'}
          </dd>
        </dl>
      ))}
      <p>
        {pathOnly
          ? '授权按程序路径记录，程序或应用更新后仍然有效。'
          : '程序或插件更新后，需要重新授权。'}
      </p>
      {prompt?.error ? <p role="alert">{prompt.error}</p> : null}
    </AppModal>
  );
  return { authorize, dialog };
}
