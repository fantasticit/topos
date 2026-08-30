import type { UiServicesFactory } from '@topos/ui-extension';
import { ConnectorsPane } from '@/AppPanes.js';
import { uiMarkdown } from '@/ui-markdown.js';
import { uiSourceEditor } from '@/ui-source-editor.js';

/** 原有交互用例经过真实插件座位和宿主编辑端口，不再注入 App 的业务状态。 */
export function SkillUi(props: {
  readonly skills?: readonly { readonly name: string; readonly description?: string }[];
  readonly workflows?: readonly string[];
  readonly onReadAsset?: ((kind: string, name: string) => Promise<string | undefined>) | undefined;
  readonly onWriteAsset?: ((kind: string, name: string, body: string) => unknown) | undefined;
}) {
  const services: UiServicesFactory = () => ({
    markdown: uiMarkdown,
    sourceEditor: uiSourceEditor,
    control: {
      async call(method, params) {
        if (method === '@topos/plugin-skill.list') {
          return props.skills ?? [];
        }
        if (method === '@topos/plugin-skill.read') {
          const body = await props.onReadAsset?.('skill', String(params?.name));
          return { body };
        }
        if (method === '@topos/plugin-skill.write') {
          const result = await props.onWriteAsset?.(
            'skill',
            String(params?.name),
            String(params?.body),
          );
          if (result === false) {
            throw new Error('保存失败');
          }
          return {};
        }
        return undefined;
      },
    },
  });
  return (
    <ConnectorsPane
      uiServices={services}
      workspaceId="w1"
      defaultTab="@topos/plugin-skill:skills"
    />
  );
}
