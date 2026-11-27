import { useState } from 'react';
import { ActionButton, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import type { SystemPageProps } from '../model/system-page.js';
import { Notice, SystemDialog } from './SystemPrimitives.js';
import { DiagnosticsExportDialog } from './DiagnosticsExportDialog.js';
import styles from './system-settings.module.css';
export function HelpCenter(props: SystemPageProps) {
  const [dialog, setDialog] = useState<'guide' | 'export'>();
  return (
    <div className={styles.page}>
      <SettingsGroup title="帮助与支持">
        <SettingsRow title="开始使用指南" description="了解模型、工作区、确认事项与任务结果。">
          <ActionButton onClick={() => setDialog('guide')}>查看指南</ActionButton>
        </SettingsRow>
        <SettingsRow title="快捷操作" description="查看和调整当前窗口支持的快捷键。">
          <ActionButton onClick={() => props.navigate('shortcuts')}>快捷键</ActionButton>
        </SettingsRow>
        <SettingsRow title="问题诊断" description="手动检测运行环境，或先预览再导出诊断报告。">
          <div className={styles.actions}>
            <ActionButton onClick={() => props.navigate('diagnostics')}>运行自检</ActionButton>
            <ActionButton onClick={() => setDialog('export')}>准备报告</ActionButton>
          </div>
        </SettingsRow>
      </SettingsGroup>
      {props.visible && dialog === 'guide' ? (
        <SystemDialog title="开始使用指南" onClose={() => setDialog(undefined)}>
          <ol className={styles.reader}>
            <li>
              <strong>配置可用模型</strong>
              <p>打开模型设置，添加你实际使用的模型来源，确认连接后选择模型。</p>
            </li>
            <li>
              <strong>选择任务工作区</strong>
              <p>为任务选择本机目录，再清楚描述需要完成的工作。</p>
            </li>
            <li>
              <strong>检查需要确认的事项</strong>
              <p>在任务中查看操作范围和待确认请求，作出明确选择。</p>
            </li>
            <li>
              <strong>核对结果并继续协作</strong>
              <p>从任务记录和文件入口核对结果；需要时补充信息或继续提问。</p>
            </li>
          </ol>
          <Notice>关闭指南不会更改模型、工作区或任务。</Notice>
          <ActionButton
            onClick={() => {
              setDialog(undefined);
              props.navigate('model');
            }}
          >
            打开模型设置
          </ActionButton>
        </SystemDialog>
      ) : null}
      {props.visible && dialog === 'export' ? (
        <DiagnosticsExportDialog onClose={() => setDialog(undefined)} />
      ) : null}
    </div>
  );
}
