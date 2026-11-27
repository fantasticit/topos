import { Button, Input, Select, Space, Tag } from 'antd';
import { useState } from 'react';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { QUESTIONS, type PreviewState } from './fixtures.js';
import { PreviewContent } from './preview-state.js';
export function HistorySearch(props: { state: PreviewState; onClose: () => void }) {
  const [query, setQuery] = useState('验证');
  const [notice, setNotice] = useState('');
  const rows = [
    { title: '整理上线检查项', text: QUESTIONS[2]! },
    { title: '补齐交付验收记录', text: '验证失败与恢复路径，记录需要人工确认的事项。' },
  ].filter((row) => `${row.title}${row.text}`.includes(query));
  return (
    <AppModal
      open
      title="搜索任务正文"
      width={680}
      onCancel={props.onClose}
      footer={
        <div className="q1-toolbar">
          <small className="q1-muted">仅本机正文 · 不包含不可访问的工作区</small>
          <Button onClick={props.onClose}>关闭</Button>
        </div>
      }
    >
      <Input.Search
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onSearch={() => setNotice('已检索本地演示内容。')}
        placeholder="搜索任务标题或正文"
        aria-label="搜索任务正文"
      />
      <Space className="q1-gap">
        <Select
          aria-label="搜索工作区"
          defaultValue="all"
          options={[
            { value: 'all', label: '全部工作区' },
            { value: 'project', label: '产品交付' },
          ]}
        />
        <Tag>关键词检索</Tag>
        <span className="q1-muted">语义检索未连接</span>
      </Space>
      <PreviewContent
        state={rows.length === 0 && props.state === 'main' ? 'empty' : props.state}
        empty="没有匹配的任务正文。请更换关键词或扩大搜索范围。"
        retry={() => setNotice('已重新读取本地样例。')}
      >
        {rows.map((row) => (
          <Button
            block
            type="text"
            className="q1-search-row"
            key={row.title}
            onClick={() => setNotice(`已定位“${row.title}”中的匹配提问；仅改变预览选择。`)}
          >
            <strong>{row.title}</strong>
            <span>{row.text}</span>
            <small>产品交付 · 提问正文</small>
          </Button>
        ))}
      </PreviewContent>
      <p role="status" className="q1-muted">
        {notice}
      </p>
    </AppModal>
  );
}
