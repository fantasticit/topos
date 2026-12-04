/**
 * 接管卡的独立页面入口：平台把本插件声明在输入请求槽里的界面装进作答位置，这一页连上平台、
 * 取当前请求、画卡。作答走 `input-request.answer`，「打开浏览器」走本插件的 control。
 *
 * 主题：连上平台后根节点的 `data-scheme` 由平台推送维护，组件库的主题随它切换。
 * 取不到本插件的请求或连不上平台时不画卡、不出文字（没有已批的一句）；作答位置留空，
 * 用户仍可停止这一轮（`design.md` §13.9）。
 */
import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import {
  connectPluginSurface,
  surfaceRootOptions,
  type PluginSurfaceClient,
} from '@topos/plugin-ui-api';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { useColorScheme } from '@topos/ui/shared/theme/use-scheme.js';
import { HANDOFF_SURFACE_ID, type HandoffPayload } from '../../handoff-methods.js';
import '../surface.css';
import { HandoffCard } from './HandoffCard.js';
import { handoffPayloadOf } from './handoff-request.js';

function Page(props: { readonly client: PluginSurfaceClient; readonly payload: HandoffPayload }) {
  return (
    <SurfaceConfigProvider scheme={useColorScheme()} locale={zhCN}>
      <main className="ba-handoff-page">
        <HandoffCard client={props.client} payload={props.payload} />
      </main>
    </SurfaceConfigProvider>
  );
}

export async function mountHandoffSurface(element: HTMLElement): Promise<() => void> {
  const client = await connectPluginSurface(HANDOFF_SURFACE_ID, { waitForThemeCommit: true });
  const payload = handoffPayloadOf(await client.call('input-request.current'));
  if (payload === null) {
    client.close();
    throw new Error('handoff request is not recognized');
  }
  const root = createRoot(element, surfaceRootOptions());
  root.render(<Page client={client} payload={payload} />);
  return () => {
    root.unmount();
    client.close();
  };
}

const element =
  typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('#root');
if (element !== null) {
  document.documentElement.dataset.surfaceInline = 'true';
  void mountHandoffSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
  });
}
