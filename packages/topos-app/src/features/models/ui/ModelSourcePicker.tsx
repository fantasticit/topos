/**
 * 首次引导的模型一步（U26 / S9）：直接摆添加向导第 1 步的服务商网格与「从本机应用导入」，
 * 选定服务商后用前进按钮打开同一个添加向导，预先选中它。不另做一套表单。
 */
import { useState } from 'react';
import { Button } from '@topos/ui/controls.js';
import type { ListedModel, ListedModelChannel } from '@/platform/host/contracts/model-listings.js';
import { byLocalReadiness, presetProviders } from '../model/model-providers.js';
import type { ModelPurposeOption } from '../model/model-purpose-options.js';
import { ModelAddDialog } from './model-add-dialog.js';
import { ModelExchangeDialog } from './ModelExchangeDialog.js';
import type { ModelAction } from './model-profile-update.js';
import { ProviderConnectionChoices } from './ProviderConnectionChoices.js';
import { useLocalProviders } from './use-local-providers.js';
import styles from './model-center.module.css';

export function ModelSourcePicker(props: {
  run: ModelAction;
  channels: readonly ListedModelChannel[];
  models: readonly ListedModel[];
  currentModelId: string | null;
  purposeOptions: readonly ModelPurposeOption[];
}) {
  const localProviders = useLocalProviders(props.run, true);
  const providers = [...byLocalReadiness(localProviders), ...presetProviders()];
  const [selected, setSelected] = useState<string>();
  const [wizard, setWizard] = useState(false);
  const [importing, setImporting] = useState(false);
  return (
    <div className={styles.dialogBody} data-model-source-picker="true">
      <ProviderConnectionChoices
        providers={providers}
        query=""
        selectedId={selected}
        connected={() => false}
        onSelect={setSelected}
        onChange={() => setSelected(undefined)}
      />
      <div className={styles.stepTools}>
        <Button type="link" data-model-import-local="true" onClick={() => setImporting(true)}>
          从本机应用导入
        </Button>
        <Button
          type="primary"
          disabled={selected === undefined}
          data-model-source-next="true"
          onClick={() => setWizard(true)}
        >
          连接并读取模型
        </Button>
      </div>
      {wizard ? (
        <ModelAddDialog
          channels={props.channels}
          models={props.models}
          currentModelId={props.currentModelId}
          purposeOptions={props.purposeOptions}
          run={props.run}
          initialProviderId={selected}
          onClose={() => setWizard(false)}
          onReadFailed={() => undefined}
          onReadSucceeded={() => undefined}
        />
      ) : null}
      {importing ? (
        <ModelExchangeDialog
          kind="local"
          run={props.run}
          onClose={() => setImporting(false)}
          onImported={() => setImporting(false)}
        />
      ) : null}
    </div>
  );
}
