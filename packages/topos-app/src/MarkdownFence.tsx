import { createContext, useContext, useMemo, useSyncExternalStore } from 'react';
import { CodeBlock, type CustomRenderer, type CustomRendererProps } from 'streamdown';
import type { UiMarkdownFenceInput, UiScope } from '@topos/ui-extension';
import { appUiExtensions, PluginMountPoint } from './ui-extensions.js';
import { TranscriptExtensionContext } from './ui-transcript-context.js';

export const MarkdownFenceLiveContext = createContext(false);

function useFenceContributions() {
  const context = useContext(TranscriptExtensionContext);
  let scope: UiScope = 'root';
  if (context.sessionId !== undefined) {
    scope = 'session';
  } else if (context.workspaceId !== undefined) {
    scope = 'session-maybe';
  }
  // 未变化的快照保持身份，不为每段正文制造一次订阅后的空更新。
  const snapshot = useMemo(() => {
    let cached = appUiExtensions.list('markdown.fence', scope);
    return () => {
      const next = appUiExtensions.list('markdown.fence', scope);
      if (next.length !== cached.length || next.some((one, index) => one !== cached[index])) {
        cached = next;
      }
      return cached;
    };
  }, [scope]);
  return useSyncExternalStore(appUiExtensions.subscribe, snapshot, snapshot);
}

/** 组件身份独立于流式正文，输入更新不会销毁插件里的表单状态。 */
function MarkdownFence(props: CustomRendererProps) {
  const context = useContext(TranscriptExtensionContext);
  const live = useContext(MarkdownFenceLiveContext);
  const contributions = useFenceContributions();
  const contribution = contributions.find((one) => one.key === props.language);
  const input: UiMarkdownFenceInput = useMemo(
    () => ({
      code: props.code,
      language: props.language,
      live,
      workspaceId: context.workspaceId,
      sessionId: context.sessionId,
    }),
    [props.code, props.language, live, context.workspaceId, context.sessionId],
  );
  const fallback = (
    <CodeBlock code={props.code} language={props.language} isIncomplete={props.isIncomplete} />
  );
  return contribution === undefined ? (
    fallback
  ) : (
    <PluginMountPoint
      contribution={contribution}
      input={input}
      services={context.services}
      fallback={fallback}
    />
  );
}

/** 只交出已注册语言，普通代码与 Mermaid 仍归 Streamdown 原生渲染。 */
export function useMarkdownFenceRenderers(): CustomRenderer[] {
  const contributions = useFenceContributions();
  return useMemo(
    () =>
      contributions.map((one) => ({
        language: one.key,
        component: MarkdownFence,
      })),
    [contributions],
  );
}
