import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Alert, DatePicker, Form, Select } from 'antd';
import { Button, Input } from '@topos/ui/controls.js';
import dayjs, { type Dayjs } from 'dayjs';
import 'dayjs/locale/zh-cn.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import type { CalendarItem } from '../model/calendar.js';
import styles from './calendar.module.css';
export interface WorkspaceChoice {
  id: string;
  name: string;
}
interface Values {
  title: string;
  date: Dayjs;
  priority: CalendarItem['priority'];
  dueAt: Dayjs | null;
  remindAt: Dayjs | null;
  workspaceId: string | null;
  notes: string;
}
export function CalendarEditor({
  item,
  day,
  workspaces,
  busy,
  error,
  onSave,
  onCancel,
  onReload,
}: {
  item: CalendarItem | null;
  day: string;
  workspaces: readonly WorkspaceChoice[];
  busy: boolean;
  error: string;
  onSave: (input: Record<string, unknown>) => void;
  onCancel: () => void;
  onReload: () => void;
}) {
  const [form] = Form.useForm<Values>();
  const initial: Values = {
    title: item?.title ?? '',
    date: dayjs(item?.date ?? day),
    priority: item?.priority ?? 'normal',
    dueAt: item?.dueAt == null ? null : dayjs(item.dueAt),
    remindAt: item?.remindAt == null ? null : dayjs(item.remindAt),
    workspaceId: item?.workspaceId ?? '',
    notes: item?.notes ?? '',
  };
  return (
    <AppModal
      open
      title={item === null ? '新建事项' : '编辑事项'}
      width={560}
      footer={
        <div className={styles.formFooter ?? ''}>
          <Button disabled={busy} onClick={onCancel}>
            取消
          </Button>
          <WaitButton type="primary" onClick={() => form.submit()} waiting={busy}>
            保存
          </WaitButton>
        </div>
      }
      mask={{ closable: false }}
      onCancel={() => {
        if (!busy) {
          onCancel();
        }
      }}
      keyboard={!busy}
      closable={!busy}
    >
      <Form<Values>
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
            event.preventDefault();
          }
        }}
        form={form}
        layout="vertical"
        initialValues={initial}
        disabled={busy}
        requiredMark="optional"
        className={styles.editor ?? ''}
        onFinish={(values) =>
          onSave({
            ...(item === null ? {} : { id: item.id, revision: item.revision }),
            title: values.title.trim(),
            date: values.date.format('YYYY-MM-DD'),
            priority: values.priority,
            dueAt: values.dueAt?.valueOf() ?? null,
            remindAt: values.remindAt?.valueOf() ?? null,
            workspaceId: values.workspaceId || null,
            notes: values.notes ?? '',
          })
        }
      >
        {error ? (
          <Alert
            type="error"
            showIcon
            title={error}
            action={
              <Button size="small" disabled={busy} onClick={onReload}>
                重新加载
              </Button>
            }
          />
        ) : null}
        <Form.Item
          name="title"
          label="事项名称"
          rules={[{ required: true, whitespace: true, message: '请输入事项名称。' }]}
        >
          <Input autoFocus maxLength={300} placeholder="填写事项名称" aria-label="事项名称" />
        </Form.Item>
        <div className={styles.formRow ?? ''}>
          <Form.Item
            name="date"
            label="计划日期"
            rules={[{ required: true, message: '请选择计划日期。' }]}
          >
            <DatePicker
              format="YYYY-MM-DD"
              allowClear={false}
              inputReadOnly={false}
              aria-label="计划日期"
              className={styles.fullWidth ?? ''}
            />
          </Form.Item>
          <Form.Item name="priority" label="优先级" rules={[{ required: true }]}>
            <Select
              aria-label="优先级"
              options={[
                { value: 'high', label: '高' },
                { value: 'normal', label: '普通' },
                { value: 'low', label: '低' },
              ]}
            />
          </Form.Item>
        </div>
        <div className={styles.formRow ?? ''}>
          <Form.Item name="dueAt" label="截止时间">
            <DatePicker
              showTime={{ format: 'HH:mm' }}
              format="YYYY-MM-DD HH:mm"
              needConfirm={false}
              placeholder="选择截止时间"
              aria-label="截止时间"
              className={styles.fullWidth ?? ''}
            />
          </Form.Item>
          <Form.Item
            name="remindAt"
            label="提醒时间"
            dependencies={['dueAt']}
            rules={[
              {
                validator: (_, value: Dayjs | null) => {
                  const due = form.getFieldValue('dueAt');
                  return value && due && value.valueOf() > due.valueOf()
                    ? Promise.reject(new Error('提醒时间不能晚于截止时间。'))
                    : Promise.resolve();
                },
              },
            ]}
          >
            <DatePicker
              showTime={{ format: 'HH:mm' }}
              format="YYYY-MM-DD HH:mm"
              needConfirm={false}
              placeholder="选择提醒时间"
              aria-label="提醒时间"
              className={styles.fullWidth ?? ''}
            />
          </Form.Item>
        </div>
        <Form.Item name="workspaceId" label="关联工作区">
          <Select
            aria-label="关联工作区"
            options={[
              { value: '', label: '不关联工作区' },
              ...(item?.workspaceId && !workspaces.some((one) => one.id === item.workspaceId)
                ? [{ value: item.workspaceId, label: '原关联工作区不可用', disabled: true }]
                : []),
              ...workspaces.map((one) => ({ value: one.id, label: one.name })),
            ]}
          />
        </Form.Item>
        <Form.Item name="notes" label="备注">
          <Input.TextArea
            rows={3}
            maxLength={10000}
            placeholder="补充说明（选填）"
            aria-label="备注"
          />
        </Form.Item>
      </Form>
    </AppModal>
  );
}
