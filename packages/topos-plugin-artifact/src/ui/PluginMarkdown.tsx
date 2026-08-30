import { createContext, useContext, useEffect, useRef } from 'react';
import type { UiMarkdown, UiMarkdownInput } from '@topos/ui-extension';

export const MarkdownContext = createContext<UiMarkdown | undefined>(undefined);

/** 独立预览时保留可读文本；宿主提供服务时使用相同的安全 Markdown 渲染器。 */
export function MarkdownBody(props: UiMarkdownInput) {
  const service = useContext(MarkdownContext);
  const container = useRef<HTMLDivElement>(null);
  const handle = useRef<ReturnType<UiMarkdown['mount']> | undefined>(undefined);
  const { text, live } = props;
  useEffect(() => {
    if (service === undefined || container.current === null) {
      return;
    }
    const mounted = service.mount(container.current, { text, live });
    handle.current = mounted;
    return () => {
      handle.current = undefined;
      mounted.dispose();
    };
    // 内容更新走 handle.update，不因流式文字重建渲染根。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service]);
  useEffect(() => handle.current?.update({ text, live }), [text, live]);
  return service === undefined ? <pre>{text}</pre> : <div ref={container} />;
}
