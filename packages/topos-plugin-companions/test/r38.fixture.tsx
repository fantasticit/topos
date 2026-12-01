import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/theme/button-geometry.css';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { MemoryView } from '@/surface/MemoryView.js';
import { createPort } from '@/surface/port.js';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.documentElement.dataset['bgImage'] = 'off';
let records = query.has('empty')
  ? []
  : Array.from({ length: 15 }, (_, index) => ({
      id: `record-${index}`,
      revision: 1,
      text:
        index === 0
          ? '偏好先阅读结论，再查看必要的解释。'
          : `${index + 1}：${'比较选项时，优先说明差异与适用条件。'.repeat((index % 4) + 1)}`,
    }));
const port = createPort(
  {
    call: async () => null,
    callControl: async (method, params) => {
      if (method.endsWith('.list')) {
        return records;
      }
      if (method.endsWith('.get')) {
        return { text: '希望获得清晰、准确的说明。' };
      }
      if (method.endsWith('.create')) {
        records = [...records, { id: 'added', revision: 1, text: String(params?.['text']) }];
      }
      if (method.endsWith('.update')) {
        records = records.map((record) =>
          record.id === params?.['id']
            ? { ...record, text: String(params?.['text']), revision: record.revision + 1 }
            : record,
        );
      }
      if (method.endsWith('.remove')) {
        records = records.filter((record) => record.id !== params?.['id']);
        return { removed: true };
      }
      return {};
    },
  },
  'r38',
);
createRoot(document.getElementById('root')!).render(
  <SurfaceConfigProvider scheme={scheme} locale={zhCN}>
    {/* 设置宿主的 shell/body 使用同一表面和文字角色，隔离文档的透明根不承担背景。 */}
    <div data-r38-settings-surface>
      <main data-r38-settings-content>
        <MemoryView port={port} companionId="r38" />
      </main>
    </div>
  </SurfaceConfigProvider>,
);
