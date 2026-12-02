import { Alert, Button, Select, Space, Switch } from 'antd';
import { useState } from 'react';
import { SettingsShell } from '@/app/composition/SettingsShell.js';
import type { SettingsNavSection } from '@/app/composition/settings-nav.js';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { PreviewContent } from './preview-state.js';
import type { PreviewState } from './fixtures.js';
const nav: SettingsNavSection[] = [
  {
    id: 'preferences',
    title: '偏好设置',
    items: [
      { key: 'user', title: '通用', description: '显示语言与通知' },
      { key: 'personalization', title: '个性化', description: '回答偏好' },
    ],
  },
  {
    id: 'model',
    title: '模型',
    items: [
      { key: 'model', title: '模型来源', description: '连接与模型' },
      { key: 'auxiliary', title: '辅助模型', description: '标题与下一步推荐' },
    ],
  },
];
export function PreviewSettings(props: {
  scene: string;
  state: PreviewState;
  onClose: () => void;
  onScene: (scene: string) => void;
}) {
  const tab = props.scene === 'language' ? 'user' : 'auxiliary';
  return (
    <SettingsShell
      open
      tab={tab}
      nav={nav}
      pages={[]}
      retained={null}
      onClose={props.onClose}
      onPick={(value) => props.onScene(value === 'user' ? 'language' : 'assistance')}
      renderPage={() => <SettingsContent scene={props.scene} state={props.state} />}
    />
  );
}
function SettingsContent(props: { scene: string; state: PreviewState }) {
  const [language, setLanguage] = useState('zh-CN');
  const [enabled, setEnabled] = useState(true);
  const [notice, setNotice] = useState('');
  const options = [
    { value: 'text', label: '文本模型 · 本地演示来源' },
    { value: 'none', label: '未选择模型' },
  ];
  return (
    <div className="q1-settings">
      <PreviewContent
        state={props.state}
        empty={
          props.scene === 'language'
            ? '尚未选择显示语言，请选择跟随系统或所需语言。'
            : '尚未配置辅助来源。可先保留手动命名与普通输入。'
        }
        retry={() => setNotice('已重新载入本地预览。')}
      >
        {props.scene === 'language' ? (
          <>
            <SettingsGroup title="语言">
              <SettingsRow title="显示语言" description="用于界面和错误说明，不改变回答语言。">
                <Select
                  aria-label="显示语言"
                  value={language}
                  onChange={setLanguage}
                  options={[
                    { value: 'system', label: '跟随系统' },
                    { value: 'zh-CN', label: '简体中文' },
                    { value: 'en', label: 'English' },
                  ]}
                />
              </SettingsRow>
              <SettingsRow title="当前有效语言" description="未支持的系统语言回退至简体中文。">
                <span>{language === 'en' ? 'English' : '简体中文'}</span>
              </SettingsRow>
            </SettingsGroup>
            <SettingsGroup title="错误说明预览">
              <Alert
                type="info"
                showIcon
                title={language === 'en' ? 'The content has changed' : '内容已变化，本次操作未完成'}
                description={
                  language === 'en'
                    ? 'Refresh the content, review the changes, and confirm again.'
                    : '其他操作已更新数据。请刷新当前内容，核对后重新确认。'
                }
              />
            </SettingsGroup>
            <p className="q1-muted">自定义名称和对话正文保持原文；本页为语言切换初稿。</p>
          </>
        ) : (
          <>
            <SettingsGroup title="辅助模型" description="每项用途独立选择来源；不改变主对话模型。">
              {['任务标题', '下一步推荐'].map((title) => (
                <SettingsRow
                  key={title}
                  title={title}
                  description={
                    title === '任务标题'
                      ? '首次完成后生成，手动名称始终优先。'
                      : '完成回答后生成建议，由您选择是否填入。'
                  }
                >
                  <Select aria-label={`${title}模型`} defaultValue="text" options={options} />
                </SettingsRow>
              ))}
            </SettingsGroup>
            <SettingsGroup title="触发与连接">
              <SettingsRow
                title="自动生成标题"
                description="取消或任务历史变化后，不采用迟到结果。"
              >
                <Switch aria-label="自动生成标题" checked={enabled} onChange={setEnabled} />
              </SettingsRow>
              <SettingsRow title="检查当前来源" description="预览仅展示反馈，不发送模型请求。">
                <Button onClick={() => setNotice('本地界面演示已完成；未发送连接检查请求。')}>
                  检查连接
                </Button>
              </SettingsRow>
            </SettingsGroup>
            <Alert
              showIcon
              type="info"
              title="工作分支命名由对应能力提供"
              description="此处仅管理通用辅助用途，不改变工作区文件。"
            />
          </>
        )}
        <Space className="q1-gap">
          <Button type="primary" onClick={() => setNotice('选择仅保存在本地预览，不写真实设置。')}>
            保存
          </Button>
          <span role="status">{notice}</span>
        </Space>
      </PreviewContent>
    </div>
  );
}
