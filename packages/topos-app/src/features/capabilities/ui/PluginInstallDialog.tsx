import { useCallback } from 'react';
import { RestartReadinessNotice } from '@/shared/ui/RestartReadinessNotice.js';
import { ActionButton, EditorDialog, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { PluginInstallFlow } from '@/features/capabilities/model/plugin-install-flow.js';
import type {
  PluginManagementBridge,
  PluginInstallReceipt,
} from '@/features/capabilities/model/plugin-management.js';
import { useFolderPickerWithError } from '@/shared/ui/FolderPickerProvider.js';
import { PluginDeclarations } from './PluginDetailPage.js';
import styles from './plugin-management.module.css';

export function installationPhaseLabel(phase: PluginInstallReceipt['phase']): string {
  return {
    inspecting: '检查尚未完成',
    'preview-ready': '等待确认',
    prepared: '安装等待恢复，请关闭应用后重新打开',
    committed: '安装完成，重新打开应用后生效',
    cancelled: '已取消安装',
    rejected: '安装未通过检查，请重新选择目录',
    'rolled-back': '未完成的安装已回退，可重新检查',
    'recovery-required': '安装需要恢复，请保留原目录并重新打开应用',
  }[phase];
}
export function PluginInstallDialog(props: {
  readonly bridge: PluginManagementBridge;
  readonly onClose: () => void;
  readonly onChanged: () => void;
  readonly dependencyTitles?: ReadonlyMap<string, string> | undefined;
}) {
  const { bridge } = props;
  const readReadiness = useCallback(() => bridge.call('desktop.restart.readiness', {}), [bridge]);
  const pick = useFolderPickerWithError();
  const flow = useMemo(() => new PluginInstallFlow(props.bridge), [props.bridge]);
  const lifecycle = useMemo(() => ({ active: true, owner: flow }), [flow]);
  const state = useSyncExternalStore(flow.subscribe, flow.getSnapshot);
  const [picking, setPicking] = useState(false);
  const [pickFailed, setPickFailed] = useState(false);
  useEffect(() => {
    lifecycle.active = true;
    return () => {
      lifecycle.active = false;
      void flow.cancel();
    };
  }, [flow, lifecycle]);
  const choose = async () => {
    if (pick === undefined || picking) {
      return;
    }
    setPicking(true);
    setPickFailed(false);
    try {
      const source = await pick();
      if (source !== undefined && lifecycle.active) {
        await flow.inspect(source);
      }
    } catch {
      setPickFailed(true);
    } finally {
      setPicking(false);
    }
  };
  const close = async () => {
    await flow.cancel();
    if (flow.getSnapshot().phase === 'idle') {
      props.onClose();
    }
  };
  const busy = state.phase === 'confirming' || state.phase === 'cancelling';
  const preview = state.preview;
  if ((state.phase === 'preview' || state.phase === 'confirming') && preview !== undefined) {
    return (
      <EditorDialog
        open
        title="安装插件"
        onClose={() => {
          if (flow.getSnapshot().phase === 'preview') {
            void close();
          }
        }}
        submitLabel="确认安装"
        disabled={!preview.canInstall}
        onSubmit={async () => {
          await flow.confirm();
          if (flow.getSnapshot().receipt?.phase === 'committed') {
            props.onChanged();
          }
          // 结果必须留在本层显示，不能让编辑原语提前关闭。
          if (flow.getSnapshot().phase === 'uncertain') {
            throw new Error('INSTALL_UNCERTAIN');
          }
        }}
      >
        <div className={styles.form}>
          <div>
            <h3>{preview.title}</h3>
            <p>本地目录 · {preview.version}</p>
          </div>
          <SettingsGroup title="安装范围">
            <SettingsRow
              title="当前数据目录的全部工作区"
              description={`重新打开应用后生效 · ${preview.defaultEnabled ? '默认启用' : '默认停用'}`}
            >
              {null}
            </SettingsRow>
          </SettingsGroup>
          <PluginDeclarations value={preview.declarations} />
          <SettingsGroup title="依赖与检查">
            <SettingsRow
              title={
                preview.dependencies.length === 0
                  ? '未声明插件依赖'
                  : `声明 ${preview.dependencies.length} 项依赖`
              }
            >
              {null}
            </SettingsRow>
            {preview.dependencies.map((dependency) => (
              <SettingsRow
                key={dependency.id}
                title={props.dependencyTitles?.get(dependency.id) ?? '尚未装配的依赖'}
                description={`${dependency.required ? '必需' : '可选'} · ${dependency.range}`}
              >
                {null}
              </SettingsRow>
            ))}
            {preview.issues.map((_issue, index) => (
              <SettingsRow
                key={`issue-${index}`}
                title="需要处理"
                description="此项未通过兼容性或依赖检查，请使用与当前应用及已安装插件兼容的发行目录。"
              >
                {null}
              </SettingsRow>
            ))}
            {preview.optionalIssues.map((_issue, index) => (
              <SettingsRow
                key={`optional-${index}`}
                title="部分能力受限"
                description="缺少兼容的可选依赖，部分能力将不可用。"
              >
                {null}
              </SettingsRow>
            ))}
          </SettingsGroup>
          <p>安装会复制已检查的内容，不执行安装脚本。运行和资源访问权限仍需单独批准。</p>
          <code className={styles.digest}>{preview.digest}</code>
        </div>
      </EditorDialog>
    );
  }
  return (
    <AppModal
      open
      title="从本地安装插件"
      onCancel={() => {
        if (!busy) {
          void close();
        }
      }}
      closable={!busy}
      keyboard={!busy}
      mask={{ closable: false }}
      footer={null}
    >
      <div className={styles.form}>
        <RestartReadinessNotice
          active={state.receipt?.phase === 'committed'}
          read={readReadiness}
        />
        {state.phase === 'idle' || state.phase === 'error' ? (
          <>
            <p>选择已构建的完整插件目录。暂不支持压缩包、依赖下载或安装脚本。</p>
            <ActionButton
              disabled={pick === undefined || picking}
              loading={picking}
              onClick={() => void choose()}
            >
              选择插件目录
            </ActionButton>
            {pick === undefined ? <p role="status">当前环境无法选择目录，请使用桌面端。</p> : null}
          </>
        ) : null}
        {pickFailed || state.phase === 'error' ? (
          <p role="alert">无法检查所选目录。请确认目录可读、内容完整后重新选择。</p>
        ) : null}
        {state.phase === 'inspecting' ? <p role="status">正在检查插件内容与依赖…</p> : null}
        {busy ? <p role="status">正在核对安装结果，请保留当前窗口…</p> : null}
        {state.phase === 'uncertain' ? (
          <>
            <p role="alert">尚未确认安装结果，请重新读取记录，避免重复安装。</p>
            <ActionButton onClick={() => void flow.reconcile()}>读取安装结果</ActionButton>
          </>
        ) : null}
        {state.receipt === undefined ? null : (
          <div role="status" data-install-phase={state.receipt.phase}>
            <h3>{state.receipt.title}</h3>
            <p>{installationPhaseLabel(state.receipt.phase)}</p>
          </div>
        )}
        <div className={styles.actions}>
          <ActionButton disabled={busy} onClick={() => void close()}>
            {state.phase === 'result' ? '完成' : '取消'}
          </ActionButton>
        </div>
      </div>
    </AppModal>
  );
}
