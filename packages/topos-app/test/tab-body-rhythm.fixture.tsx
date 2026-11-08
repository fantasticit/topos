/** 通用宿主页面几何夹具：量标题带、正文槽、滚动归属与平台页签节奏。 */
import { PaneTabs } from '@topos/ui/shared/ui/PaneTabs.js';
import { Tabs } from 'antd';
import { createRoot } from 'react-dom/client';

import { AppWorkbar } from '@/app/shell/AppWorkbar.js';
import type { MainRoute } from '@/app/routing/nav.js';
import { LoadingSurface } from '@/app/routing/plugin-surface-loading.js';
import surface from '@/app/routing/plugin-surface-host.module.css';
import routes from '@/app/composition/workspace-routes.module.css';
import shell from '@/shared/ui/layout.module.css';
import panes from '@/shared/ui/panes.module.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

interface FixturePage {
  readonly id: string;
  readonly route: MainRoute;
  readonly title?: string;
}

const pages: readonly FixturePage[] = [
  { id: 'workspaces', route: 'workspaces' },
  { id: 'plugins', route: 'plugins' },
  { id: 'extension', route: 'fixture-route', title: '扩展页面' },
];

function GenericPluginCatalog() {
  return (
    <Tabs
      className={panes.pluginTabs ?? ''}
      activeKey="catalog"
      items={[
        {
          key: 'catalog',
          label: '扩展目录',
          children: (
            <div className={panes.tabBody ?? ''} data-tab-body="fixture">
              <section data-first-segment="plugins" data-rhythm-segment>
                运行时扩展
              </section>
              <section data-rhythm-segment>工作区扩展</section>
              <section data-rhythm-segment>用户扩展</section>
            </div>
          ),
        },
      ]}
    />
  );
}

function Page(props: FixturePage) {
  const content = (
    <div data-page-span={props.id} style={{ minHeight: 1040, width: '100%' }}>
      {props.id === 'plugins' ? (
        <GenericPluginCatalog />
      ) : (
        <div data-first-segment={props.id}>通用宿主正文</div>
      )}
      <div data-nested-region={props.id} style={{ minHeight: 980 }}>
        页面内容由宿主正文槽统一滚动。
      </div>
    </div>
  );
  return (
    <section
      data-pane={props.id}
      className={shell.stage}
      style={{ height: 520, flex: '0 0 520px' }}
    >
      <AppWorkbar route={props.route} routeTitle={props.title} connected />
      <div className={shell.body} data-page-body={props.id}>
        {props.id === 'extension' ? (
          <div className={routes.retainedRoute}>
            <LoadingSurface ready layout="page" delayFeedback={false} focus={false}>
              <div className={surface.embedded} data-plugin-surface="fixture-route">
                {content}
              </div>
            </LoadingSurface>
          </div>
        ) : (
          content
        )}
      </div>
    </section>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <div style={{ display: 'flex', flexDirection: 'column', gap: 60 }}>
    {pages.map((page) => (
      <Page key={page.id} {...page} />
    ))}
    <div data-testid="shared-pane-tabs-divider">
      <PaneTabs items={[{ key: 'visible', label: '保留分隔线' }]} />
      <PaneTabs showDivider={false} items={[{ key: 'hidden', label: '隐藏分隔线' }]} />
    </div>
  </div>,
);
