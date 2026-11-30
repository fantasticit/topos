import 'antd/dist/reset.css';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { ComposerDock } from '@/features/conversation/ui/composer/ComposerDock.js';
import { ModelRuntimeProvider } from '@/features/models/application/task-model-choice.js';
import { initialState } from '@/app/composition/app-state.js';
import { submitTurn } from '@/features/conversation/data/session-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';

const params = new URLSearchParams(location.search);
const scheme = params.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
const base: ListedModel = {
  id: 'plain',
  channelId: 'local',
  channelDisplayName: '本机来源',
  displayName: '普通模型',
  remoteModelId: 'local',
  purpose: 'chat',
  defaults: { purpose: 'chat' },
  references: [],
  inputModalities: ['text'],
  outputModalities: ['text'],
  available: true,
};
const models: ListedModel[] = [
  base,
  ...Array.from({ length: 35 }, (_, i): ListedModel => ({
    ...base,
    id: `reason-${i}`,
    channelId: 'reason',
    channelDisplayName: '推理来源',
    displayName: i === 34 ? '长名称模型'.repeat(20) : `推理模型 ${i}`,
    contextWindow: 1050000,
    thinking: {
      kind: 'levels',
      mapping: 'reasoning_effort',
      defaultValue: 'low',
      options: [
        { value: 'low', label: '低', enabled: true },
        { value: 'high', label: '高', enabled: true },
      ],
    },
  })),
];
const bridge: HostBridge = {
  async call(method, payload) {
    const response = await fetch('/r27i-rpc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, params: payload }),
    });
    return response.json();
  },
  attach: () => undefined,
  subscribe: () => () => undefined,
  close: () => undefined,
  closed: new Promise(() => undefined),
};
function Fixture() {
  const [modelId, setModelId] = useState('reason-34');
  const [value, setValue] = useState<string>();
  return (
    <SurfaceConfigProvider scheme={scheme}>
      <ModelRuntimeProvider bridge={bridge}>
        <div
          style={{
            padding: 16,
            paddingTop: 40,
            height: '100vh',
            display: 'flex',
            alignItems: 'flex-end',
          }}
        >
          <ComposerDock
            state={{ ...initialState(), workspaceId: 'r27i', currentSessionId: 's' }}
            dispatch={() => undefined}
            placement="transcript"
            workspaces={Array.from({ length: 20 }, (_, i) => ({
              id: `w${i}`,
              name: `工作区 ${i}`,
            }))}
            files={[]}
            current={undefined}
            lastError=""
            models={models}
            currentModelId={modelId}
            onSend={(payload) => {
              void submitTurn(
                bridge,
                's',
                payload.text,
                payload.sandboxMode,
                payload.modelProfileId,
                payload.thinkingValue,
                payload.annotations,
                payload.modelSelection,
              );
            }}
            onStop={() => undefined}
            onAnswer={() => undefined}
            onSelectWorkspace={() => undefined}
            onCreateWorkspace={() => undefined}
            onSelectModel={setModelId}
            thinking={{ value, onChange: setValue }}
          />
        </div>
      </ModelRuntimeProvider>
    </SurfaceConfigProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
