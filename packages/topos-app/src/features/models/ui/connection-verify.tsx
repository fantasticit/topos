/**
 * 添加向导第 1 步的「验证并继续」（U24 / S5）与自定义地址识别（U25 / S12）。
 *
 * 保存前先用表单里的连接信息发一次 1 词元的真实生成（宿主 `model.channel.probe`，不落盘）：
 * 密钥被拒（401/403）、额度不足（402）、连不上都停在本步、保留输入；其余失败不说明密钥有问题，
 * 照常进入选择模型。自定义地址探测失败时再做一次有限的只读识别，给一条可一键采纳的建议。
 *
 * 取消或 `Esc` 关掉弹窗即中止：卸载后迟到的结论一律丢弃，什么都不写盘。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@topos/ui/controls.js';
import { CircleAlert, CircleCheck, ExternalLink } from '@topos/ui/icons.js';
import { desktopOpenerOf, openExternalLink } from '@/platform/desktop/open-link.js';
import type { ModelAction } from './model-profile-update.js';
import styles from './connection-verify.module.css';

/** 连接成功后停留多久再进入第 2 步；减少动态效果时同样切换，只是没有过渡。 */
export const VERIFIED_HOLD_MS = 600;

export interface VerifyTarget {
  readonly protocol: 'openai-compatible' | 'anthropic-messages';
  readonly baseUrl: string;
  readonly auth: 'bearer' | 'none';
  readonly apiKey: string;
  readonly credentialHeader?: 'authorization' | undefined;
  readonly providerId: string;
  /** 失败文字里的 {来源}。 */
  readonly sourceName: string;
  /** 端点不提供目录时用来探测的模型。 */
  readonly probeModel?: string | undefined;
  /** 自定义地址：探测失败时做服务类型识别。 */
  readonly custom: boolean;
}

export interface Suggestion {
  readonly label: string;
  readonly baseUrl: string;
  readonly protocol: 'openai-compatible' | 'anthropic-messages';
}

export type VerifyState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'verifying' }
  | { readonly phase: 'passed' }
  | {
      readonly phase: 'failed';
      readonly message?: string | undefined;
      readonly suggestion?: Suggestion | undefined;
      readonly unrecognized?: boolean | undefined;
    };

interface ProbeResult {
  readonly status?: unknown;
  readonly category?: unknown;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 拦下保存的三类结论；其余失败不说明凭据有问题，返回 `undefined`。 */
function blockingMessage(category: unknown, sourceName: string): string | undefined {
  if (category === 'auth') {
    return `密钥无效：${sourceName} 拒绝了测试请求。请核对密钥后重试。`;
  }
  if (category === 'quota-exhausted') {
    return '密钥有效，但账户额度不足。请在服务商控制台充值后重试。';
  }
  if (category === 'network') {
    return '无法连接到该地址。请检查地址、网络与代理设置后重试。';
  }
  return undefined;
}

function suggestionOf(raw: unknown, target: VerifyTarget): Suggestion | undefined {
  const value = (raw ?? {}) as Record<string, unknown>;
  const { label, baseUrl, protocol } = value;
  if (
    typeof label !== 'string' ||
    typeof baseUrl !== 'string' ||
    (protocol !== 'openai-compatible' && protocol !== 'anthropic-messages')
  ) {
    return undefined;
  }
  /* 建议与现状一样就不是建议。 */
  return baseUrl === target.baseUrl.trim().replace(/\/+$/u, '') && protocol === target.protocol
    ? undefined
    : { label, baseUrl, protocol };
}

export function useConnectionVerify(
  run: ModelAction,
  onPassed: (target: VerifyTarget) => void,
): {
  readonly state: VerifyState;
  readonly verify: (target: VerifyTarget) => void;
  readonly reset: () => void;
} {
  const [state, setState] = useState<VerifyState>({ phase: 'idle' });
  const ticket = useRef(0);
  /* 已识别过、确实认不出的地址：再点一次就按 OpenAI 兼容继续（T143 的承诺）。 */
  const unrecognizedUrl = useRef<string | undefined>(undefined);
  const passed = useRef(onPassed);
  passed.current = onPassed;
  useEffect(
    () => () => {
      ticket.current += 1;
    },
    [],
  );
  const reset = useCallback(() => {
    ticket.current += 1;
    setState({ phase: 'idle' });
  }, []);

  const verify = (target: VerifyTarget) => {
    const mine = ticket.current + 1;
    ticket.current = mine;
    const live = () => ticket.current === mine;
    setState({ phase: 'verifying' });
    void (async () => {
      let result: ProbeResult;
      try {
        result = ((await run('model.channel.probe', {
          protocol: target.protocol,
          baseUrl: target.baseUrl.trim(),
          auth: target.auth,
          providerId: target.providerId,
          ...(target.apiKey.trim() === '' ? {} : { apiKey: target.apiKey.trim() }),
          ...(target.credentialHeader === undefined
            ? {}
            : { credentialHeader: target.credentialHeader }),
          ...(target.probeModel === undefined ? {} : { remoteModelId: target.probeModel }),
        })) ?? {}) as ProbeResult;
      } catch (error: unknown) {
        if (live()) {
          setState({ phase: 'failed', message: messageOf(error) });
        }
        return;
      }
      if (!live()) {
        return;
      }
      if (result.status === 'connected') {
        setState({ phase: 'passed' });
        window.setTimeout(() => {
          if (live()) {
            passed.current(target);
          }
        }, VERIFIED_HOLD_MS);
        return;
      }
      const blocking = blockingMessage(result.category, target.sourceName);
      if (result.category === 'auth' || result.category === 'quota-exhausted') {
        setState({ phase: 'failed', message: blocking });
        return;
      }
      const url = target.baseUrl.trim();
      if (target.custom && unrecognizedUrl.current !== url) {
        const detected = await run('model.endpoint.detect', {
          baseUrl: url,
          ...(target.apiKey.trim() === '' ? {} : { apiKey: target.apiKey.trim() }),
        }).catch(() => undefined);
        if (!live()) {
          return;
        }
        const suggestion = suggestionOf(detected, target);
        if (suggestion === undefined) {
          unrecognizedUrl.current = url;
        }
        setState({
          phase: 'failed',
          message: blocking,
          ...(suggestion === undefined ? { unrecognized: true } : { suggestion }),
        });
        return;
      }
      if (blocking !== undefined) {
        setState({ phase: 'failed', message: blocking });
        return;
      }
      setState({ phase: 'idle' });
      passed.current(target);
    })();
  };
  return { state, verify, reset };
}

/** 探测进行中、通过、失败、识别建议四种反馈。成功与失败都带形状，不只靠颜色。 */
export function VerifyFeedback(props: {
  state: VerifyState;
  onAdopt: (suggestion: Suggestion) => void;
}) {
  const { state } = props;
  if (state.phase === 'verifying') {
    return (
      <p role="status" className={styles.status} data-model-verify="verifying">
        正在发送一次测试请求…
      </p>
    );
  }
  if (state.phase === 'passed') {
    return (
      <p role="status" className={styles.passed} data-model-verify="passed">
        <CircleCheck size={14} aria-hidden="true" />
        连接成功
      </p>
    );
  }
  if (state.phase !== 'failed') {
    return null;
  }
  return (
    <>
      {state.message === undefined ? null : (
        <p role="alert" className={styles.failed} data-model-verify="failed">
          <CircleAlert size={14} aria-hidden="true" />
          {state.message}
        </p>
      )}
      {state.suggestion === undefined ? null : (
        <div className={styles.suggestion} data-model-verify-suggestion="true">
          <p>
            该地址看起来是 {state.suggestion.label} 服务，建议改用 {state.suggestion.baseUrl}。
          </p>
          <Button
            type="primary"
            data-model-verify-adopt="true"
            onClick={() => props.onAdopt(state.suggestion!)}
          >
            采用建议
          </Button>
        </div>
      )}
      {state.unrecognized ? (
        <p className={styles.status} data-model-verify-unrecognized="true">
          未能识别服务类型，将按 OpenAI 兼容接口连接。
        </p>
      ) : null}
    </>
  );
}

/** 「获取 API 密钥」：桌面壳里交给系统浏览器，浏览器里照常新开页。 */
export function ApiKeyLink(props: { url: string }) {
  return (
    <a
      className={styles.keyLink}
      href={props.url}
      target="_blank"
      rel="noreferrer"
      data-model-key-link="true"
      onClick={(event) => {
        if (desktopOpenerOf(window)) {
          event.preventDefault();
          void openExternalLink(window, props.url);
        }
      }}
    >
      获取 API 密钥
      <ExternalLink size={12} aria-hidden="true" />
    </a>
  );
}
