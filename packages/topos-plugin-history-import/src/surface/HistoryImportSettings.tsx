import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Table } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { ActionButton, SelectField, SettingsGroup, SettingsRow, TextField } from '@topos/ui/v6.js';
import {
  HistoryController,
  type HistoryCandidate,
  type HistoryPort,
} from './history-controller.js';
import { HistoryPreviewDialog } from './HistoryPreviewDialog.js';
import './settings.css';
export function HistoryImportSettings({
  client,
}: {
  client: HistoryPort & Pick<PluginSurfaceClient, 'call'>;
}) {
  const controller = useMemo(() => new HistoryController(client), [client]);
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const [source, setSource] = useState('');
  const [directory, setDirectory] = useState('');
  const [pickError, setPickError] = useState(false);
  useEffect(() => {
    void controller.sources();
    return () => controller.dispose();
  }, [controller]);
  const selected = state.sources.find((one) => one.id === source);
  const reset = async () => {
    if (state.scanned || state.preview) {
      await controller.cancel();
    }
  };
  const chooseDirectory = async () => {
    setPickError(false);
    try {
      const value = (await client.call('folder.pick', {})) as { path?: string | null };
      if (typeof value?.path === 'string') {
        await reset();
        setDirectory(value.path);
      }
    } catch {
      setPickError(true);
    }
  };
  return (
    <div className="history-import-settings">
      <header className="history-import-toolbar">
        <h2>其他工具历史</h2>
        <ActionButton disabled={state.pending} onClick={() => void controller.sources()}>
          重新读取来源
        </ActionButton>
      </header>
      {state.error ? <p role="alert">{state.error}</p> : null}
      <SettingsGroup
        title="导入来源"
        description="只读取明确选择的本机目录。来源文件不会修改，执行权限、登录状态和运行队列不会迁入。"
      >
        <SettingsRow title="来源工具">
          <SelectField
            label="来源工具"
            value={source}
            disabled={state.pending}
            onChange={(event) => {
              setSource(event.target.value);
              void reset();
            }}
          >
            <option value="">请选择来源</option>
            {state.sources.map((one) => (
              <option key={one.id} value={one.id}>
                {one.label}
                {one.availability === 'available' ? '' : ' · 暂不支持'}
              </option>
            ))}
          </SelectField>
        </SettingsRow>
        {selected && selected.availability !== 'available' ? (
          <p role="status">
            当前来源{selected.availability === 'unconfirmed' ? '格式尚未确认' : '格式暂不支持'}
            ，请使用可导出的受支持格式。
          </p>
        ) : null}
        <TextField
          label="授权目录路径"
          value={directory}
          disabled={state.pending}
          onChange={(event) => {
            setDirectory(event.target.value);
            void reset();
          }}
        />
        <div className="history-import-toolbar">
          <ActionButton disabled={state.pending} onClick={() => void chooseDirectory()}>
            选择目录
          </ActionButton>
          <ActionButton
            disabled={state.pending || selected?.availability !== 'available' || !directory.trim()}
            onClick={() => void controller.scan(source, directory.trim())}
          >
            扫描历史
          </ActionButton>
          {state.pending ? (
            <ActionButton onClick={() => void controller.cancel()}>取消扫描或预览</ActionButton>
          ) : null}
        </div>
        {pickError ? (
          <p role="alert">当前无法打开目录选择器。可输入本机目录的完整路径后扫描。</p>
        ) : null}
      </SettingsGroup>
      {state.pending ? <p role="status">正在读取或检查本机历史…</p> : null}
      <CandidateList
        items={state.items}
        scanned={state.scanned}
        busy={state.pending}
        preview={(id) => void controller.preview(id)}
      />
      <p className="history-import-note">
        当前仅提供已适配格式的只读扫描与预览。任务创建能力未连接时不会导入副本；工具结果仅作为证据文本，不会执行。
      </p>
      {state.receipt ? <p role="status">已创建独立任务副本。</p> : null}
      {state.preview ? <HistoryPreviewDialog controller={controller} /> : null}
    </div>
  );
}
function CandidateList(props: {
  items: HistoryCandidate[];
  scanned: boolean;
  busy: boolean;
  preview: (id: string) => void;
}) {
  if (!props.scanned) {
    return <p>选择来源和目录后扫描历史记录。</p>;
  }
  return (
    <SettingsGroup title={`历史记录 · ${props.items.length}`}>
      <Table<HistoryCandidate>
        size="small"
        rowKey="id"
        dataSource={props.items}
        pagination={{ pageSize: 10, showSizeChanger: false }}
        scroll={{ x: 480 }}
        locale={{ emptyText: '所选目录没有可预览的历史记录' }}
        columns={[
          {
            title: '来源文件',
            dataIndex: 'name',
            render: (name: string) => <span className="history-import-file">{name}</span>,
          },
          {
            title: '大小',
            dataIndex: 'bytes',
            render: (bytes: number) => `${(bytes / 1024).toFixed(1)} KiB`,
          },
          {
            title: '操作',
            key: 'action',
            render: (_value: unknown, item) => (
              <ActionButton disabled={props.busy} onClick={() => props.preview(item.id)}>
                预览消息
              </ActionButton>
            ),
          },
        ]}
      />
    </SettingsGroup>
  );
}
