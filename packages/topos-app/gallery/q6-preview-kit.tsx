/** 仅供离线初稿：由画廊注入真实控件，不向产品注册页面或写入存储。 */
import * as React from 'react';
import * as controls from 'antd';
import { PreviewModal } from './q6-preview-modal.js';
const antd = { ...controls, Modal: PreviewModal };
import * as ui from '@topos/ui/v6.js';
import { createElement as h, type ReactNode, type ComponentType } from 'react';

export type PreviewState = 'main' | 'empty' | 'loading' | 'error' | 'disconnected';
export interface PreviewProps {
  state: PreviewState;
}
export interface PreviewDefinition {
  title: string;
  description: string;
  placement: 'settings' | 'collection' | 'conversation';
  sidebar?: ReactNode;
  navigationTitle?: string;
  Component: ComponentType<PreviewProps>;
}
export function previewAction(label: string) {
  window.dispatchEvent(new CustomEvent('gallery-preview-action', { detail: label }));
}
export function button(label: string, onClick?: () => void, primary = false, disabled = false) {
  return h(
    antd.Button,
    {
      onClick: onClick ?? (() => previewAction(label)),
      type: primary ? 'primary' : 'default',
      disabled,
    },
    label,
  );
}
export function row(title: string, description: string, control?: ReactNode) {
  return h(ui.SettingsRow, { title, description, key: title, children: control });
}
export function group(title: string, ...children: ReactNode[]) {
  return h(ui.SettingsGroup, { title, key: title, children });
}
export function note(text: string, type: 'info' | 'warning' | 'error' | 'success' = 'info') {
  if (type === 'info') {
    return h('p', { className: 'q6-note' }, text);
  }
  return h(antd.Alert, { title: text, type, showIcon: true });
}
export function table(headers: string[], data: string[][], selectable = false) {
  return h(antd.Table, {
    size: 'small',
    pagination: false,
    scroll: { x: 460 },
    columns: headers.map((title, index) => ({ title, dataIndex: `c${index}`, key: title })),
    dataSource: data.map((values, index) =>
      Object.fromEntries([
        ['key', String(index)],
        ...values.map((value, column) => [`c${column}`, value]),
      ]),
    ),
    ...(selectable ? { rowSelection: { defaultSelectedRowKeys: ['0'] } } : {}),
  });
}
export function PreviewBody({
  state,
  children,
  empty = '暂无记录',
  retry,
}: PreviewProps & { children: ReactNode; empty?: string; retry?: () => void }) {
  if (state === 'loading') {
    return <antd.Skeleton active={false} paragraph={{ rows: 7 }} />;
  }
  if (state === 'empty') {
    return <antd.Empty description={empty}>{button('选择本机来源')}</antd.Empty>;
  }
  if (state === 'error') {
    return (
      <antd.Result
        status="error"
        title="读取未完成"
        subTitle="原有内容保持不变，请重新检查来源。"
        extra={button('重新读取', retry)}
      />
    );
  }
  if (state === 'disconnected') {
    return (
      <antd.Result
        status="info"
        title="尚未连接"
        subTitle="连接所需能力后可继续；现有本机内容保持可用。"
        extra={button('查看连接条件')}
      />
    );
  }
  return <>{children}</>;
}
export const previewKit = {
  React,
  antd,
  ui,
  button,
  row,
  group,
  note,
  table,
  PreviewBody,
  previewAction,
};
export type PreviewKit = typeof previewKit;
