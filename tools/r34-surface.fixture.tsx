import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { ComposerPlus } from '@/features/conversation/ui/composer/ComposerPlus.js';
import type { SummonCard } from '@/features/launchpad/model/index.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
const cards = (kind: 'expert' | 'group'): SummonCard[] =>
  Array.from({ length: 12 }, (_, i) => ({
    kind,
    provider: 'r34',
    id: `${kind}-${i}`,
    lead: `candidate-${i}`,
    members: [],
    displayName: `候选 ${i} ${'用于验证长名称的内容'.repeat(8)}`,
    description: '用于验证长说明'.repeat(16),
  }));
createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <main style={{ position: 'fixed', left: 12, bottom: 20 }}>
      <ComposerPlus
        summon={{
          experts: cards('expert'),
          groups: cards('group'),
          summoned: null,
          onSummon: (ref) => {
            document.body.dataset.picked = `${ref.provider}:${ref.id}`;
          },
        }}
      />
    </main>
  </ConfigProvider>,
);
