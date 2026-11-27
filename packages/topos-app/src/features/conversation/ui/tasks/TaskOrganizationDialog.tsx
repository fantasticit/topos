import { t } from '@/shared/i18n/locale.js';
import { Button, Checkbox, Dropdown, Empty, Input, Radio, Select, Space, Spin, Tag } from 'antd';
import { Ellipsis as DotsThree } from '@topos/ui/icons.js';
import { useState } from 'react';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { useTaskRequest } from './task-session-context.js';
import { useTaskResource } from './use-task-resource.js';
import { useTaskManagement, type ViewPreferences } from './task-management-context.js';
import styles from './task-management.module.css';
interface TaskTag {
  id: string;
  name: string;
  colorToken: string;
  revision: number;
}
interface TagCatalog {
  revision: number;
  tags: TaskTag[];
  supportedColors: string[];
}
export function TaskOrganizationDialog({ onClose }: { onClose(): void }) {
  const [tab, setTab] = useState('tags');
  return (
    <AppModal
      open
      title={t('任务组织')}
      width={560}
      onCancel={onClose}
      footer={<Button onClick={onClose}>{t('完成')}</Button>}
    >
      <Radio.Group
        value={tab}
        onChange={(e) => setTab(e.target.value)}
        optionType="button"
        options={[
          { value: 'tags', label: t('标签') },
          { value: 'view', label: t('视图') },
          { value: 'navigation', label: t('导航自定义') },
        ]}
      />
      <div className={styles.stack} style={{ marginTop: 16 }}>
        {tab === 'tags' ? <TagsContent /> : null}
        {tab === 'view' ? <ViewContent /> : null}
        {tab === 'navigation' ? <NavigationContent /> : null}
      </div>
    </AppModal>
  );
}
function TagsContent() {
  const { session, call } = useTaskRequest();
  const catalog = useTaskResource<TagCatalog>('task.tags.list');
  const association = useTaskResource<{ tagIds: string[] }>('task.organize.get', {
    ...session?.ref,
  });
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<TaskTag>();
  const [draft, setDraft] = useState('');
  const [color, setColor] = useState('neutral');
  const [deleting, setDeleting] = useState<{ token: string; affectedCount: number }>();
  const save = async () => {
    if (editing) {
      await call('task.tags.update', {
        tagId: editing.id,
        name: draft,
        colorToken: color,
        expectedRevision: editing.revision,
      });
      setEditing(undefined);
    } else {
      await call('task.tags.create', {
        name,
        colorToken: 'neutral',
        expectedRevision: catalog.value?.revision,
      });
      setName('');
    }
  };
  return (
    <>
      {catalog.error || association.error ? (
        <p role="alert">
          {catalog.error || association.error}
          <Button
            onClick={() => {
              void catalog.load();
              void association.load();
            }}
          >
            重试
          </Button>
        </p>
      ) : null}
      {catalog.busy ? <Spin /> : null}
      <Space.Compact block>
        <Input
          aria-label={t('新标签名称')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          placeholder={t('标签名称')}
        />
        <Button
          disabled={!name.trim() || !catalog.value || catalog.busy}
          onClick={() => void catalog.execute(save)}
        >
          新建标签
        </Button>
      </Space.Compact>
      {catalog.value?.tags.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尚未创建标签" />
      ) : null}
      <div className={styles.scroller}>
        {catalog.value?.tags.map((tag) => (
          <div className={styles.row} key={tag.id}>
            <Checkbox
              checked={association.value?.tagIds.includes(tag.id) ?? false}
              disabled={!association.value || association.busy}
              onChange={(e) =>
                void association.execute(() =>
                  call(e.target.checked ? 'task.tags.attach' : 'task.tags.detach', {
                    ...session?.ref,
                    tagId: tag.id,
                  }),
                )
              }
            >
              <Tag>{tag.name}</Tag>
            </Checkbox>
            <Dropdown
              trigger={['click']}
              menu={{
                items: [
                  { key: 'edit', label: t('编辑标签') },
                  { key: 'up', label: t('上移'), disabled: catalog.value!.tags[0]?.id === tag.id },
                  {
                    key: 'down',
                    label: t('下移'),
                    disabled: catalog.value!.tags.at(-1)?.id === tag.id,
                  },
                  { key: 'delete', label: t('删除标签'), danger: true },
                ],
                onClick: ({ key }) => {
                  if (key === 'edit') {
                    setEditing(tag);
                    setDraft(tag.name);
                    setColor(tag.colorToken);
                  }
                  if (key === 'delete') {
                    void catalog.execute(async () =>
                      setDeleting(
                        (await call('task.tags.delete.preview', { tagId: tag.id })) as {
                          token: string;
                          affectedCount: number;
                        },
                      ),
                    );
                  }
                  if (key === 'up' || key === 'down') {
                    void catalog.execute(async () => {
                      const ids = catalog.value!.tags.map((item) => item.id);
                      const from = ids.indexOf(tag.id);
                      const to = from + (key === 'up' ? -1 : 1);
                      [ids[from], ids[to]] = [ids[to]!, ids[from]!];
                      await call('task.tags.reorder', {
                        ids,
                        expectedRevision: catalog.value!.revision,
                      });
                    });
                  }
                },
              }}
            >
              <Button type="text" icon={<DotsThree />} aria-label={`管理${tag.name}标签`} />
            </Dropdown>
          </div>
        ))}
      </div>
      <AppModal
        open={editing !== undefined}
        title={t('编辑标签')}
        onCancel={() => setEditing(undefined)}
        okText={t('保存')}
        okButtonProps={{ disabled: !draft.trim(), loading: catalog.busy }}
        onOk={() => void catalog.execute(save)}
      >
        <Input
          aria-label={t('标签名称')}
          value={draft}
          maxLength={80}
          onChange={(e) => setDraft(e.target.value)}
        />
        <Select
          aria-label={t('标签颜色')}
          value={color}
          onChange={setColor}
          options={(catalog.value?.supportedColors ?? []).map((value) => ({
            value,
            label: colorName(value),
          }))}
        />
      </AppModal>
      <AppModal
        open={deleting !== undefined}
        title={t('删除标签？')}
        onCancel={() => setDeleting(undefined)}
        okText={t('删除标签')}
        okButtonProps={{ danger: true, loading: catalog.busy }}
        onOk={() =>
          void catalog.execute(async () => {
            await call('task.tags.delete.commit', { token: deleting!.token });
            setDeleting(undefined);
            await association.load();
          })
        }
      >
        <p>将从 {deleting?.affectedCount ?? 0} 个任务中移除标签，任务与对话保留。</p>
        {catalog.error ? <p role="alert">{catalog.error}</p> : null}
      </AppModal>
    </>
  );
}
function colorName(value: string) {
  return (
    (
      {
        neutral: '中性灰',
        red: '红色',
        orange: '橙色',
        yellow: '黄色',
        green: '绿色',
        blue: '蓝色',
        purple: '紫色',
        pink: '粉色',
        cyan: '青色',
        indigo: '靛色',
        white: '浅色',
        coral: '珊瑚色',
        teal: '蓝绿色',
        lime: '黄绿色',
      } as Record<string, string>
    )[value] ?? '其他颜色'
  );
}
function ViewContent() {
  const management = useTaskManagement()!;
  const { call } = useTaskRequest();
  const resource = management.view;
  const value = resource.value?.value;
  const save = (patch: Partial<ViewPreferences>) =>
    void resource.execute(() =>
      call('task.view-preferences.set', {
        mode: management.mode,
        expectedRevision: resource.value!.revision,
        value: { ...value, ...patch },
      }),
    );
  if (!value) {
    return (
      <p role={resource.error ? 'alert' : 'status'}>
        {resource.error || '正在读取视图偏好……'}
        <Button onClick={() => void resource.load()}>{t('重试')}</Button>
      </p>
    );
  }
  return (
    <div className={styles.stack}>
      {resource.error ? <p role="alert">{resource.error}</p> : null}
      <label>{t('布局')}</label>
      <Radio.Group
        disabled={resource.busy}
        value={value.style}
        onChange={(e) => save({ style: e.target.value })}
        optionType="button"
        options={[
          { value: 'list', label: t('列表') },
          { value: 'card', label: t('卡片') },
        ]}
      />
      <label>{t('排序')}</label>
      <Select
        aria-label={t('任务排序')}
        disabled={resource.busy || management.mode === 'inbox'}
        value={value.sortBy}
        onChange={(sortBy) => save({ sortBy })}
        options={[
          { value: 'activity', label: t('最近活动') },
          { value: 'created', label: t('创建时间') },
        ]}
      />
      <label>{t('分组')}</label>
      <Select
        aria-label={t('任务分组')}
        disabled={resource.busy || management.mode === 'inbox'}
        value={value.groupBy}
        onChange={(groupBy) => save({ groupBy })}
        options={[
          { value: 'workspace', label: t('工作区') },
          { value: 'date', label: t('日期') },
          { value: 'state', label: t('状态') },
          { value: 'none', label: t('不分组') },
        ]}
      />
      <Checkbox.Group
        disabled={resource.busy}
        value={value.fields}
        onChange={(fields) => save({ fields: fields.map(String) })}
        options={[
          { value: 'time', label: t('时间') },
          { value: 'workspace', label: t('工作区') },
          { value: 'state', label: t('状态') },
          { value: 'model', label: t('模型') },
        ]}
      />
      <TagFilter
        value={value.filters.tagIds}
        onChange={(tagIds) => save({ filters: { tagIds } })}
      />
      {management.mode === 'inbox' ? (
        <p className={styles.notice}>收件箱保留四区与活动顺序，偏好独立保存。</p>
      ) : null}
    </div>
  );
}
function TagFilter(props: { value: string[]; onChange(value: string[]): void }) {
  const resource = useTaskResource<TagCatalog>('task.tags.list');
  return (
    <Select
      mode="multiple"
      aria-label={t('按标签筛选任务')}
      placeholder={t('不限标签')}
      value={props.value}
      onChange={props.onChange}
      options={resource.value?.tags.map((tag) => ({ value: tag.id, label: tag.name })) ?? []}
    />
  );
}
function NavigationContent() {
  const management = useTaskManagement()!;
  const { call } = useTaskRequest();
  const resource = management.navigation;
  const value = resource.value?.value;
  if (!value) {
    return (
      <p role={resource.error ? 'alert' : 'status'}>
        {resource.error || '正在读取导航偏好……'}
        <Button onClick={() => void resource.load()}>{t('重试')}</Button>
      </p>
    );
  }
  const ids = [
    ...value.orderedContributionRefs,
    ...management.entries
      .map((item) => item.id)
      .filter((id) => !value.orderedContributionRefs.includes(id)),
  ];
  const save = (orderedContributionRefs: string[], hiddenContributionRefs: string[]) =>
    void resource.execute(() =>
      call('navigation.preferences.set', {
        expectedRevision: resource.value!.revision,
        value: { orderedContributionRefs, hiddenContributionRefs },
      }),
    );
  return (
    <>
      {resource.error ? <p role="alert">{resource.error}</p> : null}
      <p className={styles.notice}>
        固定入口保留；自定义入口按下列顺序排列在固定入口之后。已卸载入口的偏好保留。
      </p>
      {ids.map((id, index) => {
        const entry = management.entries.find((item) => item.id === id);
        return (
          <div className={styles.row} key={id}>
            <Checkbox
              disabled={!entry || resource.busy}
              checked={!value.hiddenContributionRefs.includes(id)}
              onChange={(e) =>
                save(
                  ids,
                  e.target.checked
                    ? value.hiddenContributionRefs.filter((item) => item !== id)
                    : [...value.hiddenContributionRefs, id],
                )
              }
            >
              {entry?.title ?? t('当前不可用的入口')}
            </Checkbox>
            <Space>
              <Button
                size="small"
                disabled={index === 0 || resource.busy}
                onClick={() => {
                  const next = [...ids];
                  [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
                  save(next, value.hiddenContributionRefs);
                }}
              >
                上移
              </Button>
              <Button
                size="small"
                disabled={index === ids.length - 1 || resource.busy}
                onClick={() => {
                  const next = [...ids];
                  [next[index + 1], next[index]] = [next[index]!, next[index + 1]!];
                  save(next, value.hiddenContributionRefs);
                }}
              >
                下移
              </Button>
            </Space>
          </div>
        );
      })}
      {!ids.length ? <p>没有可自定义的贡献入口。</p> : null}
    </>
  );
}
