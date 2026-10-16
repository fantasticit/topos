import type { McpClientSession } from '@topos/plugin-mcp';

type Field = {
  type: 'string' | 'integer' | 'boolean';
  description: string;
};
interface MeetingMethod {
  name: string;
  description: string;
  flags: Record<string, Field>;
  required: string[];
  readOnly: boolean;
}
const text = (description: string): Field => ({ type: 'string', description });
const integer = (description: string): Field => ({ type: 'integer', description });
const meetingId = { 'meeting-id': text('会议 ID') };
const pagination = {
  'page-token': text('上次结果返回的分页游标'),
  'page-size': integer('每页条数'),
};
const details = {
  subject: text('会议主题'),
  start: text('开始时间，带时区的 ISO 8601'),
  end: text('结束时间，带时区的 ISO 8601'),
  password: text('4 至 6 位会议密码'),
  timezone: text('IANA 时区'),
  'waiting-room': { type: 'boolean' as const, description: '是否启用等候室' },
  invitees: text('受邀成员 openid，逗号分隔'),
};
function method(
  name: string,
  description: string,
  flags: Record<string, Field>,
  required: string[],
  readOnly: boolean,
): MeetingMethod {
  return { name, description, flags, required, readOnly };
}
/** 依据官方 tmeet v1.0.16 的命令与标志登记；认证、日志、任意 API 不进入业务工具。 */
export const MEETING_METHODS: readonly MeetingMethod[] = [
  method(
    'meeting_list',
    '查询进行中及即将开始的腾讯会议。',
    { start: details.start, end: details.end, ...pagination },
    [],
    true,
  ),
  method('meeting_get', '查询腾讯会议详情。', meetingId, ['meeting-id'], true),
  method(
    'meeting_create',
    '创建腾讯会议。请确认时间、主题和受邀成员后执行。',
    details,
    ['subject', 'start', 'end'],
    false,
  ),
  method(
    'meeting_update',
    '修改腾讯会议，只传入需要修改的字段。',
    {
      ...meetingId,
      subject: details.subject,
      start: details.start,
      end: details.end,
      password: details.password,
      timezone: details.timezone,
      'waiting-room': details['waiting-room'],
    },
    ['meeting-id'],
    false,
  ),
  method(
    'meeting_cancel',
    '取消腾讯会议。周期性会议通过 meeting-type 指定单次或整个系列。',
    {
      ...meetingId,
      'sub-meeting-id': text('周期性会议的子会议 ID'),
      'meeting-type': integer('0 单次会议，1 整个周期系列'),
    },
    ['meeting-id'],
    false,
  ),
  method(
    'meeting_invitees-list',
    '查询腾讯会议受邀成员。',
    { ...meetingId, ...pagination },
    ['meeting-id'],
    true,
  ),
  method(
    'meeting_invitees-add',
    '向腾讯会议添加受邀成员。',
    { ...meetingId, invitees: details.invitees },
    ['meeting-id', 'invitees'],
    false,
  ),
  method(
    'meeting_invitees-remove',
    '移除腾讯会议受邀成员。',
    { ...meetingId, invitees: details.invitees },
    ['meeting-id', 'invitees'],
    false,
  ),
];
export function meetingTools(): Awaited<ReturnType<McpClientSession['listTools']>> {
  return MEETING_METHODS.map((one) => ({
    name: one.name,
    description: one.description,
    inputSchema: {
      type: 'object',
      properties: one.flags,
      required: one.required,
      additionalProperties: false,
    },
    annotations: { readOnlyHint: one.readOnly, destructiveHint: !one.readOnly },
  }));
}
export function meetingArgs(name: string, raw: unknown): string[] {
  const one = MEETING_METHODS.find((entry) => entry.name === name);
  if (!one || !raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('腾讯会议操作或参数无效，请使用已列出的工具。');
  }
  const input = raw as Record<string, unknown>;
  const missing = one.required.filter((key) => input[key] === undefined);
  if (missing.length > 0) {
    throw new Error(`缺少必填参数：${missing.join('、')}。`);
  }
  const args = name.split('_');
  for (const [key, value] of Object.entries(input)) {
    const field = Object.hasOwn(one.flags, key) ? one.flags[key] : undefined;
    if (!field) {
      throw new Error(`参数 ${key} 不存在，可用参数：${Object.keys(one.flags).join('、')}。`);
    }
    if (!validValue(field, value)) {
      throw new Error(`参数 ${key} 的类型应为 ${field.type}。`);
    }
    args.push(`--${key}=${String(value)}`);
  }
  return [...args, '--format=json'];
}
function validValue(field: Field, value: unknown): boolean {
  if (field.type === 'integer') {
    return Number.isSafeInteger(value) && Number(value) >= 0;
  }
  if (field.type === 'boolean') {
    return typeof value === 'boolean';
  }
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= 8192 &&
    !value.includes('\0')
  );
}
