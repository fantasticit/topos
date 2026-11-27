/** 语音界面的事前初稿；状态只留在组件内，不请求麦克风或转写服务。 */
import { useState } from 'react';
import { Button, Checkbox, Input, Modal, Select, Space, Switch, Tabs, Tag } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { Blank, Draft, mountDraft, view, type DraftState } from './draft.js';

function VoiceSettings({ state }: { state: DraftState }) {
  const [enabled, setEnabled] = useState(true);
  const [language, setLanguage] = useState('auto');
  const [saved, setSaved] = useState(false);
  const available = state !== 'empty' && state !== 'disconnected';
  return (
    <div className="q4-stack">
      <SettingsGroup title="语音转写">
        <SettingsRow title="语音输入" description="录音转为文字后先供您审阅，不自动发送。">
          <Switch
            aria-label="语音输入"
            checked={available && enabled}
            disabled={!available}
            onChange={setEnabled}
          />
        </SettingsRow>
        <SettingsRow title="转写模型" description="录音将发送至您配置的 OpenAI 服务。">
          <Select
            aria-label="转写模型"
            className="q4-field"
            value={available ? 'transcribe' : undefined}
            placeholder="选择转写模型"
            options={[{ value: 'transcribe', label: '语音转写 · 本机档案' }]}
          />
        </SettingsRow>
        <SettingsRow title="识别语言" description="混合语言建议使用自动识别。">
          <Select
            aria-label="识别语言"
            value={language}
            onChange={setLanguage}
            options={[
              { value: 'auto', label: '自动识别' },
              { value: 'zh-CN', label: '简体中文' },
              { value: 'en', label: '英语' },
            ]}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="听写">
        <SettingsRow
          title="按住快捷键听写"
          description="松开按键结束录音，先预览文字再插入目标应用。"
        >
          <Button>设置快捷键</Button>
        </SettingsRow>
        <SettingsRow title="录音时降低系统声音" description="减少扬声器声音对识别的影响。">
          <Switch aria-label="录音时降低系统声音" defaultChecked />
        </SettingsRow>
        <SettingsRow title="提示音" description="开始和结束录音时播放简短提示。">
          <Switch aria-label="提示音" defaultChecked />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="本机数据">
        <SettingsRow
          title="词典与转写历史"
          description="词典帮助识别术语；历史仅在开启后保存在本机。"
        >
          <Button onClick={() => changeView('library')}>管理</Button>
        </SettingsRow>
      </SettingsGroup>
      {!available ? (
        <Blank
          title="尚未配置转写服务"
          action={<Button onClick={() => setSaved(true)}>配置转写模型</Button>}
        />
      ) : null}
      <div className="q4-actions">
        <span role="status" className="q4-note">
          {saved ? '已在预览中保存' : ''}
        </span>
        <Button type="primary" onClick={() => setSaved(true)}>
          保存
        </Button>
      </div>
    </div>
  );
}
function changeView(next: string) {
  const url = new URL(location.href);
  url.searchParams.set('view', next);
  location.assign(url);
}
function VoiceLibrary({ state }: { state: DraftState }) {
  const [terms, setTerms] = useState(state === 'empty' ? [] : ['梅莉', '项目交付', '验收清单']);
  const [input, setInput] = useState('');
  const [history, setHistory] = useState(
    state === 'empty'
      ? []
      : [
          '请把今天的评审结论整理为三项待办，并标明各自的负责人。',
          '下周一之前完成文档校对，保留需要进一步确认的内容。',
        ],
  );
  const [enabled, setEnabled] = useState(true);
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <Tabs
        defaultActiveKey="dictionary"
        items={[
          {
            key: 'dictionary',
            label: '词典',
            children: (
              <div className="q4-stack">
                <p className="q4-note">添加常用名称和术语，帮助识别专有词汇。</p>
                <Space.Compact block>
                  <Input
                    aria-label="添加术语"
                    placeholder="输入一个术语"
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    onPressEnter={() => {
                      if (input.trim()) {
                        setTerms([...terms, input.trim()]);
                        setInput('');
                      }
                    }}
                  />
                  <Button
                    onClick={() => {
                      if (input.trim()) {
                        setTerms([...terms, input.trim()]);
                        setInput('');
                      }
                    }}
                  >
                    添加
                  </Button>
                </Space.Compact>
                {terms.length ? (
                  <div className="q4-card">
                    {terms.map((term, index) => (
                      <div className="q4-row" key={`${term}-${index}`}>
                        <span>{term}</span>
                        <Button
                          type="text"
                          aria-label={`删除术语 ${term}`}
                          onClick={() => setTerms(terms.filter((_, i) => i !== index))}
                        >
                          删除
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <Blank title="暂无词典术语" />
                )}
              </div>
            ),
          },
          {
            key: 'history',
            label: '转写历史',
            children: (
              <div className="q4-stack">
                <SettingsGroup title="保存偏好">
                  <SettingsRow
                    title="保存转写历史"
                    description="只保存文字，不保存录音。关闭后清除现有历史。"
                  >
                    <Switch
                      aria-label="保存转写历史"
                      checked={enabled}
                      onChange={(next) => {
                        if (next) {
                          setEnabled(true);
                        } else {
                          setConfirm(true);
                        }
                      }}
                    />
                  </SettingsRow>
                </SettingsGroup>
                {history.length ? (
                  <div className="q4-card">
                    {history.map((text, index) => (
                      <div className="q4-row" key={text}>
                        <div>
                          <p>{text}</p>
                          <small className="q4-note">
                            本机记录 · {index === 0 ? '今天 09:20' : '昨天 16:45'}
                          </small>
                        </div>
                        <Button onClick={() => setHistory(history.filter((_, i) => i !== index))}>
                          删除
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <Blank title="暂无转写历史" />
                )}
                <div className="q4-actions">
                  <Button danger disabled={!history.length} onClick={() => setConfirm(true)}>
                    清空历史
                  </Button>
                </div>
              </div>
            ),
          },
        ]}
      />
      <Modal
        title="清除转写历史？"
        open={confirm}
        onCancel={() => setConfirm(false)}
        okText="清除"
        cancelText="取消"
        onOk={() => {
          setHistory([]);
          setEnabled(false);
          setConfirm(false);
        }}
      >
        <p>仅清除本机保存的转写文字。此操作无法撤销。</p>
      </Modal>
    </>
  );
}
function Dictation({ state }: { state: DraftState }) {
  const [text, setText] = useState(state === 'empty' ? '' : '请整理本次评审结论，标明待确认事项。');
  const [phase, setPhase] = useState('review');
  const [confirmed, setConfirmed] = useState(false);
  const unavailable = state === 'disconnected';
  return (
    <div className="q4-compact q4-stack">
      <div className="q4-toolbar">
        <Tag>{phase === 'recording' ? '正在录音' : '待审阅'}</Tag>
      </div>
      <p className="q4-note">目标：当前任务的输入框</p>
      {text ? (
        <Input.TextArea
          aria-label="转写文字"
          value={text}
          autoSize={{ minRows: 4, maxRows: 8 }}
          onChange={(event) => setText(event.target.value)}
        />
      ) : (
        <Blank title="尚无转写结果" />
      )}
      <Checkbox checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)}>
        确认将录音发送至所选转写服务
      </Checkbox>
      <div className="q4-toolbar">
        <Button
          disabled={!confirmed || unavailable}
          onClick={() => setPhase(phase === 'recording' ? 'review' : 'recording')}
        >
          {phase === 'recording' ? '结束录音' : '重新录音'}
        </Button>
        <Button
          onClick={() => {
            setText('');
            setPhase('cancelled');
          }}
        >
          取消
        </Button>
        <Button type="primary" disabled={!text || unavailable} onClick={() => setPhase('inserted')}>
          插入草稿
        </Button>
      </div>
      <span role="status" className="q4-note">
        {phase === 'inserted'
          ? '文字已插入预览草稿，尚未发送。'
          : '请先核对文字；此操作不会发送任务。'}
      </span>
    </div>
  );
}
function Content({ state, previewView }: { state: DraftState; previewView: string }) {
  if (previewView === 'dictation') {
    return <Dictation state={state} />;
  }
  if (previewView === 'library') {
    return <VoiceLibrary state={state} />;
  }
  return <VoiceSettings state={state} />;
}
export function mountPluginSurface(
  element: HTMLElement,
  client?: { report(summary: { height: number }): Promise<void> },
  previewView = view,
) {
  if (previewView === 'dictation') {
    void client?.report({ height: 440 });
  }
  return mountDraft(
    element,
    <Draft>{(state) => <Content state={state} previewView={previewView} />}</Draft>,
  );
}

/** 仅供通用 gallery 发现，不注册产品路由。 */
export const previewEntryUrl = import.meta.url;
export const previewScenes = [
  { view: 'settings', title: '语音输入', placement: 'settings', icon: 'microphone' },
  { view: 'dictation', title: '听写与回填', placement: 'addon', icon: 'microphone' },
  { view: 'library', title: '词典与历史', placement: 'settings', icon: 'books' },
] as const;
