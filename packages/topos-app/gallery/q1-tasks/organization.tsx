import { Button, Checkbox, DatePicker, Dropdown, Input, Popover, Radio, Select, Tag } from 'antd';
import { Clock, Ellipsis as DotsThree } from '@topos/ui/icons.js';
import { useState } from 'react';
import { SidebarSessionRow } from '@/features/conversation/ui/SidebarSessionRow.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { NOW, SESSIONS, type PreviewState } from './fixtures.js';
import { PreviewContent } from './preview-state.js';
export function InboxSidebar(props: { state: PreviewState; onSelect: () => void }) {
  const [snooze, setSnooze] = useState(
    new URLSearchParams(location.search).get('detail') === 'snooze',
  );
  const [until, setUntil] = useState('tomorrow');
  const [sections, setSections] = useState([0, 1, 2, 3]);
  const move = (index: number, destination: number) =>
    setSections(sections.map((section, at) => (at === index ? destination : section)));
  return (
    <section className="q1-inbox-sidebar">
      <div className="q1-toolbar">
        <Radio.Group
          size="small"
          defaultValue="inbox"
          options={[
            { value: 'list', label: '全部任务' },
            { value: 'inbox', label: '收件箱' },
          ]}
          optionType="button"
        />
      </div>
      <PreviewContent state={props.state} empty="暂时没有需要处理的任务。">
        {['待处理', '进行中', '稍后处理', '已处理'].map((title, i) => (
          <section className="q1-inbox-group" key={title}>
            <h2>
              {title}
              <span>{sections.filter((section) => section === i).length}</span>
            </h2>
            {SESSIONS.map((session, index) =>
              sections[index] === i ? (
                <div key={session.sessionId}>
                  <SidebarSessionRow
                    session={session}
                    current={index === 0}
                    now={NOW}
                    onSelect={props.onSelect}
                  />
                  {i === 2 ? <small>明天 09:00 唤回</small> : null}
                  {i === 0 || i === 2 ? (
                    <Button size="small" type="text" onClick={() => move(index, i === 2 ? 0 : 3)}>
                      {i === 2 ? '提前取回' : '完成'}
                    </Button>
                  ) : null}
                </div>
              ) : null,
            )}
          </section>
        ))}
        <Popover
          open={snooze}
          onOpenChange={setSnooze}
          trigger="click"
          placement="right"
          title="稍后处理"
          content={
            <div className="q1-snooze">
              <Radio.Group
                value={until}
                onChange={(e) => setUntil(e.target.value)}
                options={[
                  { value: 'today', label: '今天稍晚' },
                  { value: 'tomorrow', label: '明天上午 09:00' },
                  { value: 'indefinite', label: '暂不安排时间' },
                  { value: 'custom', label: '自定义时间' },
                ]}
              />
              {until === 'custom' ? <DatePicker showTime aria-label="唤回时间" /> : null}
              <Button
                type="primary"
                onClick={() => {
                  setSnooze(false);
                  setSections(sections.map((section, index) => (index === 0 ? 2 : section)));
                }}
              >
                确认延期
              </Button>
            </div>
          }
        >
          <Button type="text" icon={<Clock />}>
            稍后处理当前任务
          </Button>
        </Popover>
      </PreviewContent>
    </section>
  );
}
export function Organization(props: {
  state: PreviewState;
  onClose: () => void;
  initialTab: string;
}) {
  const [tab, setTab] = useState(props.initialTab);
  const [tags, setTags] = useState(['上线检查', '待确认', '文档']);
  const [name, setName] = useState('');
  const [deleting, setDeleting] = useState<string>();
  const [editing, setEditing] = useState<string>();
  const [tagName, setTagName] = useState('');
  const [colors, setColors] = useState<Record<string, string>>({});
  const [tagColor, setTagColor] = useState('default');
  const [navItems, setNavItems] = useState(['搜索', '插件', '资料']);
  const moveNavigation = (from: number, to: number) => {
    const next = [...navItems];
    [next[from], next[to]] = [next[to]!, next[from]!];
    setNavItems(next);
  };
  return (
    <div className="q1-organization">
      <AppModal
        open
        title="任务组织"
        width={560}
        onCancel={props.onClose}
        footer={<Button onClick={props.onClose}>完成</Button>}
      >
        <Radio.Group
          value={tab}
          onChange={(e) => setTab(e.target.value)}
          options={[
            { value: 'tags', label: '标签' },
            { value: 'view', label: '视图' },
            { value: 'navigation', label: '导航自定义' },
          ]}
          optionType="button"
        />
        <div className="q1-gap" />
        <PreviewContent state={props.state} empty="尚未创建标签。请为任务添加便于查找的分类。">
          {tab === 'view' ? <ViewOptions /> : null}
          {tab === 'tags' ? (
            <>
              <div className="q1-tag-create">
                <Input
                  aria-label="新标签名称"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="标签名称"
                />
                <Button
                  onClick={() => {
                    if (name.trim()) {
                      setTags([...tags, name.trim()]);
                      setName('');
                    }
                  }}
                >
                  新建标签
                </Button>
              </div>
              {tags.map((tag, i) => (
                <div className="q1-tag-row" key={tag}>
                  <Checkbox defaultChecked={i === 0} />
                  <Tag color={colors[tag] ?? 'default'}>{tag}</Tag>

                  <Dropdown
                    trigger={['click']}
                    menu={{
                      items: [
                        { key: 'rename', label: '重命名' },
                        { key: 'delete', label: '删除标签', danger: true },
                      ],
                      onClick: ({ key }) => {
                        if (key === 'delete') {
                          setDeleting(tag);
                        } else {
                          setEditing(tag);
                          setTagName(tag);
                          setTagColor(colors[tag] ?? 'default');
                        }
                      },
                    }}
                  >
                    <Button type="text" icon={<DotsThree />} aria-label={`管理${tag}标签`} />
                  </Dropdown>
                </div>
              ))}
            </>
          ) : null}
          {tab === 'navigation' ? (
            <>
              <p className="q1-muted">调整入口顺序或放入“更多”，不影响能力的启用状态。</p>
              {navItems.map((item, i) => (
                <div className="q1-tag-row" key={item}>
                  <Checkbox defaultChecked={i < 2}>{item}</Checkbox>
                  <Button size="small" disabled={i === 0} onClick={() => moveNavigation(i, i - 1)}>
                    上移
                  </Button>
                  <Button
                    size="small"
                    disabled={i === navItems.length - 1}
                    onClick={() => moveNavigation(i, i + 1)}
                  >
                    下移
                  </Button>
                </div>
              ))}
            </>
          ) : null}
        </PreviewContent>
      </AppModal>
      <AppModal
        open={editing !== undefined}
        title="编辑标签"
        width={420}
        onCancel={() => setEditing(undefined)}
        okText="保存"
        okButtonProps={{ disabled: !tagName.trim() }}
        onOk={() => {
          setTags(tags.map((tag) => (tag === editing ? tagName.trim() : tag)));
          setColors({ ...colors, [tagName.trim()]: tagColor });
          setEditing(undefined);
        }}
      >
        <label htmlFor="q1-tag-name">标签名称</label>
        <Input id="q1-tag-name" value={tagName} onChange={(e) => setTagName(e.target.value)} />
        <div className="q1-gap" />
        <label>标签颜色</label>
        <Select
          aria-label="标签颜色"
          value={tagColor}
          onChange={setTagColor}
          options={[
            { value: 'default', label: '中性灰' },
            { value: 'blue', label: '蓝色' },
            { value: 'green', label: '绿色' },
          ]}
        />
      </AppModal>
      <AppModal
        open={deleting !== undefined}
        title="删除标签？"
        width={420}
        onCancel={() => setDeleting(undefined)}
        okText="删除标签"
        okButtonProps={{ danger: true }}
        onOk={() => {
          setTags(tags.filter((t) => t !== deleting));
          setDeleting(undefined);
        }}
      >
        <p>“{deleting}”将从关联任务中移除，任务及对话保留。</p>
      </AppModal>
    </div>
  );
}

function ViewOptions() {
  return (
    <div className="q1-view-options">
      <label>布局</label>
      <Radio.Group
        defaultValue="list"
        optionType="button"
        options={[
          { value: 'list', label: '列表' },
          { value: 'card', label: '卡片' },
        ]}
      />
      <label>排序</label>
      <Select
        aria-label="任务排序"
        defaultValue="activity"
        options={[
          { value: 'activity', label: '最近活动' },
          { value: 'created', label: '创建时间' },
        ]}
      />
      <label>分组</label>
      <Select
        aria-label="任务分组"
        defaultValue="workspace"
        options={[
          { value: 'workspace', label: '工作区' },
          { value: 'date', label: '日期' },
          { value: 'none', label: '不分组' },
        ]}
      />
      <label>显示字段</label>
      <Checkbox.Group
        defaultValue={['time', 'state']}
        options={[
          { value: 'time', label: '时间' },
          { value: 'state', label: '状态' },
          { value: 'workspace', label: '工作区' },
        ]}
      />
      <p className="q1-muted">收件箱保持四区与活动顺序，偏好独立保存。</p>
    </div>
  );
}
