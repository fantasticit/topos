/**
 * P0-C 浏览器夹具：真实 `WorkspaceHeader` 在会话带执行者身份时的会话头（H01）。
 * 查询参数：`scheme=light|dark`、`icon`（有声明的品牌图标）、`long`（超长名字）、`persona`（同时有人设身份）。
 * 只用中性样本与自绘的示例图标，不连宿主。
 */
import 'antd/dist/reset.css';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { BrandIconProvider } from '@topos/ui/shared/ui/BrandIcon.js';
import { initialState } from '@/app/composition/app-state.js';
import { WorkspaceHeader } from '@/app/composition/WorkspaceHeader.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;

const svg = (fill: string) =>
  `data:image/svg+xml;base64,${btoa(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="${fill}"/></svg>`,
  )}`;
const icons = new Map([['seed-a', { src: svg('#4f6bed'), darkSrc: svg('#c9d3ff') }]]);
const name = query.has('long') ? '示例执行者'.repeat(12) : '示例执行者';
const executor = { name, ...(query.has('icon') ? { brand: 'seed-a' } : { brand: 'seed-missing' }) };
const presentation = {
  executor,
  ...(query.has('persona') ? { identity: { name: '示例身份' } } : {}),
};

createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <BrandIconProvider icons={icons}>
      <div data-p0c-page>
        <WorkspaceHeader
          connected
          identityHost={{ catalog: [], bridge: undefined, appearance: undefined }}
          current={{ sessionId: 's1', workspaceId: 'w', preview: '示例会话', presentation }}
          navigation={{
            state: {
              ...initialState(),
              route: 'transcript',
              currentSessionId: 's1',
              workspaceId: 'w',
            },
          }}
          inspectorOpen={false}
          onToggleInspector={() => {
            document.documentElement.dataset['p0cInspector'] = 'toggled';
          }}
        />
      </div>
    </BrandIconProvider>
  </ConfigProvider>,
);
