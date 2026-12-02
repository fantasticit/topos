import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { ActionButton, ChoiceStrip, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import { ModelPickStep } from '@/features/models/ui/model-pick-step.js';
import { CORE_MODEL_PURPOSE_OPTIONS } from '@/features/models/model/model-purpose-options.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import type { CatalogCandidate } from '@/platform/host/contracts/model-listings.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/wallpaper-surfaces.css';
import 'antd/dist/reset.css';

/** 真实公共组件与模型选择步骤；示意数据不调用供应商、不保存模型。 */
const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
const root = document.documentElement;
root.dataset.scheme = scheme;
root.dataset.bgImage = 'on';
root.style.setProperty('--background-visibility', query.get('visibility') ?? '0.7');
const image = query.get('image');
if (image) {
  root.style.backgroundImage = `url(${JSON.stringify(image)})`;
}
const entries: CatalogCandidate[] = ['model-a', 'model-b'].map((id) => ({
  id,
  displayName: id === 'model-a' ? '对话模型 A' : '对话模型 B',
  kind: 'chat',
  purpose: 'chat',
  hasConsumer: true,
  configuredCount: 0,
  sources: {},
  contextWindow: 128000,
}));
function Preview() {
  if (query.get('view') === 'surface') {
    return (
      <main style={{ padding: 48, maxWidth: 960, margin: 'auto' }}>
        <SettingsGroup title="卡片可读性">
          <SettingsRow
            title="连接信息"
            description="在高可见度壁纸上仍能读清次级说明，纹理继续透出。"
          >
            <ActionButton>查看</ActionButton>
          </SettingsRow>
        </SettingsGroup>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 24 }}>
          <ActionButton>取消</ActionButton>
          <ActionButton emphasis="primary">添加</ActionButton>
          <ChoiceStrip
            kind="filter"
            label="筛选"
            value="all"
            onChange={() => undefined}
            items={[
              { id: 'all', label: '全部' },
              { id: 'chat', label: '对话' },
            ]}
          />
        </div>
      </main>
    );
  }
  return (
    <AppModal open title="添加模型" footer={null} width={960}>
      <ModelPickStep
        channelId="preview"
        sourceLabel="模型来源"
        listing={{ entries }}
        loading={false}
        error={undefined}
        currentModelName={undefined}
        requiresDefault
        existingAliases={[]}
        existingModelIds={[]}
        purposeOptions={CORE_MODEL_PURPOSE_OPTIONS}
        saveError=""
        saving={false}
        canGoBack={false}
        onBack={() => undefined}
        onCancel={() => undefined}
        onRetry={() => undefined}
        onResolve={async () => entries[0]!}
        onSave={() => undefined}
      />
    </AppModal>
  );
}
createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme)} button={{ autoInsertSpace: false }}>
    <Preview />
  </ConfigProvider>,
);
