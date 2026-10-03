/** 通用宿主页面几何夹具：只量宿主的标题带、正文槽与滚动归属。 */
import { createRoot } from 'react-dom/client';

import { AppWorkbar } from '@/app/shell/AppWorkbar.js';
import type { MainRoute } from '@/app/routing/nav.js';
import shell from '@/shared/ui/layout.module.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

interface FixturePage {
  readonly id: string;
  readonly route: MainRoute;
  readonly title?: string;
}

const pages: readonly FixturePage[] = [
  { id: 'library', route: 'library' },
  { id: 'plugins', route: 'connectors' },
  { id: 'extension', route: 'fixture-route', title: '扩展页面' },
];

function Page(props: FixturePage) {
  return (
    <section
      data-pane={props.id}
      className={shell.stage}
      style={{ height: 520, flex: '0 0 520px' }}
    >
      <AppWorkbar route={props.route} routeTitle={props.title} connected />
      <div className={shell.body} data-page-body={props.id}>
        <div data-page-span={props.id} style={{ minHeight: 1040, width: '100%' }}>
          <div data-first-segment={props.id}>通用宿主正文</div>
          <div data-nested-region={props.id} style={{ minHeight: 980 }}>
            页面内容由宿主正文槽统一滚动。
          </div>
        </div>
      </div>
    </section>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <div style={{ display: 'flex', flexDirection: 'column', gap: 60 }}>
    {pages.map((page) => (
      <Page key={page.id} {...page} />
    ))}
  </div>,
);
