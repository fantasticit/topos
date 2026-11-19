import { Dropdown, Empty, Tag } from 'antd';
import { Button, Checkbox } from '@topos/ui/controls.js';
import { DotsThree } from '@phosphor-icons/react';
import { confirmOverlay } from '@topos/ui/shared/ui/AppOverlay.js';
import { dayDate, type CalendarItem } from '../model/calendar.js';
import styles from './calendar.module.css';
import { CalendarBody } from './CalendarBody.js';
export function CalendarItems({
  items,
  monthView,
  disabled,
  onEdit,
  onChange,
}: {
  items: readonly CalendarItem[];
  monthView: boolean;
  disabled: boolean;
  onEdit: (item: CalendarItem) => void;
  onChange: (action: 'save' | 'remove', input: Record<string, unknown>) => Promise<void>;
}) {
  const ItemHeading = monthView ? 'h3' : 'h4';
  if (items.length === 0) {
    return (
      <Empty
        className={styles.empty ?? ''}
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={monthView ? '当日暂无事项' : '本月暂无符合条件的事项'}
      />
    );
  }
  return (
    <div className={styles.itemList ?? ''}>
      {items.map((one) => (
        <article className={styles.item ?? ''} key={one.id}>
          <div className={styles.itemHead ?? ''}>
            {one.source ? null : (
              <Checkbox
                checked={one.status === 'done'}
                disabled={disabled}
                aria-label={`${one.status === 'done' ? '恢复未完成' : '标记完成'}：${one.title}`}
                onChange={() =>
                  void onChange('save', {
                    id: one.id,
                    revision: one.revision,
                    status: one.status === 'done' ? 'open' : 'done',
                  })
                }
              />
            )}

            {one.source ? (
              <ItemHeading className={`${styles.itemTitle ?? ''} ${styles.meetingTitle ?? ''}`}>
                {one.title}
              </ItemHeading>
            ) : (
              <Button
                type="text"
                className={styles.itemTitle ?? ''}
                data-selectable
                disabled={disabled}
                onClick={() => onEdit(one)}
              >
                {one.title}
              </Button>
            )}
            {one.source ? null : (
              <Dropdown
                placement="bottomRight"
                disabled={disabled}
                trigger={['click']}
                menu={{
                  items: [
                    { key: 'edit', label: '编辑事项', disabled, onClick: () => onEdit(one) },
                    {
                      key: 'remove',
                      label: '删除事项',
                      disabled,
                      danger: true,
                      onClick: () =>
                        confirmOverlay({
                          title: '删除事项',
                          content: `确定删除“${one.title}”？删除后无法恢复。`,
                          okText: '删除',
                          okButtonProps: { danger: true },
                          onOk: () => onChange('remove', { id: one.id, revision: one.revision }),
                        }),
                    },
                  ],
                }}
              >
                <Button
                  type="text"
                  size="small"
                  className={styles.itemMenu ?? ''}
                  title="更多操作"
                  aria-haspopup="menu"
                  aria-label={`更多操作：${one.title}`}
                  icon={<DotsThree size={18} weight="bold" />}
                  disabled={disabled}
                />
              </Dropdown>
            )}
          </div>
          <div className={styles.facts ?? ''}>
            {one.source ? (
              <span>
                {one.source.provider === 'outlook' ? 'Outlook' : 'QQ 邮箱'} · {meetingLabel(one)}
              </span>
            ) : null}
            {one.source && !one.source.allDay ? (
              <span>
                {new Date(one.source.startAt).toLocaleString('zh-CN')} —{' '}
                {new Date(one.source.endAt).toLocaleString('zh-CN')}
              </span>
            ) : null}
            {!monthView ? (
              <span>
                {dayDate(one.date).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}
              </span>
            ) : null}
            {one.priority === 'high' ? <Tag variant="filled">高优先级</Tag> : null}
            {one.priority === 'low' ? <span>低优先级</span> : null}
            {one.status === 'done' ? <span>已完成</span> : null}
            {one.dueAt === null || one.source ? null : (
              <span>
                {new Date(one.dueAt).toLocaleString('zh-CN', {
                  month: 'numeric',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}{' '}
                截止
              </span>
            )}
            {one.completedAt === null ? null : (
              <span>{new Date(one.completedAt).toLocaleDateString('zh-CN')} 完成</span>
            )}
          </div>
          <CalendarBody notes={one.notes} notesHtml={one.notesHtml} />
          {one.source ? <span>会议由来源日历同步，请在原日历中修改。</span> : null}
        </article>
      ))}
    </div>
  );
}

function meetingLabel(item: CalendarItem) {
  if (item.source?.cancelled) {
    return '会议已取消';
  }
  return item.source?.allDay ? '全天会议' : '会议';
}
