import { PreviewModal as Modal } from './q6-preview-modal.js';
import { useState, type CSSProperties } from 'react';
import {
  Button,
  Checkbox,
  DatePicker,
  Input,
  InputNumber,
  Radio,
  Select,
  Space,
  Statistic,
  Switch,
  Typography,
  Tooltip,
} from 'antd';
import {
  PreviewBody,
  button,
  group,
  row,
  table,
  note,
  type PreviewProps,
} from './q6-preview-kit.js';
export function StoragePreview({ state }: PreviewProps) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState('review');
  return (
    <PreviewBody state={state} empty="尚未扫描本机存储">
      <div className="q6-stack">
        {group(
          '目录位置',
          row('对话工作区', '产品研发 / 对话；仅影响新建任务。', button('更改目录')),
          row('新项目位置', '产品研发 / 项目', button('更改目录')),
          row('任务导出位置', '产品研发 / 导出；不覆盖同名文件。', button('更改目录')),
        )}
        {group(
          '本机存储',
          row(
            '本地数据占用',
            '样例合计 384 MiB，来自本地确定性夹具。',
            <Statistic value={384} suffix="MiB" />,
          ),
          row(
            '可重建缓存',
            '预览缓存 48 MiB；附件和用户资料不在清理范围。',
            button('检查缓存', () => setOpen(true)),
          ),
        )}
        {group(
          '历史维护',
          row(
            '候选历史',
            '先扫描，再核对；运行、待确认及固定任务始终保留。',
            button(
              '扫描历史',
              () => {
                setPhase('review');
                setOpen(true);
              },
              true,
            ),
          ),
          row(
            '清理前备份',
            '备份完成后才可安排清理。',
            <Switch defaultChecked aria-label="清理前备份" />,
          ),
          row(
            '存储提醒阈值',
            '只提醒，不自动删除内容。',
            <Space>
              <InputNumber aria-label="提醒阈值" defaultValue={10} min={1} />
              GiB
            </Space>,
          ),
        )}
      </div>
      <Modal
        open={open}
        width={720}
        title="核对历史维护计划"
        onCancel={() => setOpen(false)}
        footer={
          <Space>
            {button('返回', () => setOpen(false))}
            {button(
              phase === 'queued' ? '撤销安排' : '安排空闲时清理',
              () => setPhase(phase === 'queued' ? 'review' : 'queued'),
              true,
            )}
          </Space>
        }
      >
        <div className="q6-stack">
          {note(
            phase === 'queued'
              ? '样例计划等待维护窗口，可撤销。'
              : '仅清理所选历史，工作区文件保持不变。',
          )}
          {table(
            ['任务', '最近更新', '占用', '处理'],
            [
              ['交付检查', '45 天前', '24 MiB', '可清理'],
              ['资料核对', '32 天前', '16 MiB', '可清理'],
              ['当前任务', '今天', '8 MiB', '受保护'],
            ],
            true,
          )}
          <Checkbox defaultChecked>清理前创建可验证备份</Checkbox>
          <p className="q6-muted">这是本地样例计划，不扫描或删除真实存储。</p>
        </div>
      </Modal>
    </PreviewBody>
  );
}
export function UsagePreview({ state }: PreviewProps) {
  const data = [12, 24, 18, 46, 32, 56, 42];
  const [selectedDay, setSelectedDay] = useState(30);
  return (
    <PreviewBody state={state} empty="所选范围没有用量记录">
      <div className="q6-stack">
        <div className="q6-toolbar">
          <Radio.Group
            defaultValue="month"
            optionType="button"
            options={[
              { label: '近 7 天', value: 'week' },
              { label: '近 30 天', value: 'month' },
              { label: '全部', value: 'all' },
            ]}
          />
          <Space wrap>
            <Select
              aria-label="来源筛选"
              defaultValue="all"
              options={[
                { value: 'all', label: '全部来源' },
                { value: 'local', label: '本机服务' },
              ]}
            />
            <DatePicker.RangePicker />
          </Space>
        </div>
        {note('统计以本机保留的运行记录为准；未知用量不计为零。')}
        <div className="q6-toolbar">
          <Statistic title="输入 token" value={184000} />
          <Statistic title="输出 token" value={46000} />
          <Statistic title="缓存命中率" value={32} suffix="%" />
          <Statistic title="连续活跃" value={7} suffix="天" />
        </div>
        {group(
          '活跃历史',
          <div className="q6-heatmap" aria-label="近三十天活跃记录">
            {Array.from({ length: 30 }, (_, index) => {
              const value = data[index - 23] ?? 0;
              const label = `11 月 ${index + 1} 日：${value * 1000} token`;
              return (
                <Tooltip key={index} title={label}>
                  <Button
                    type="text"
                    className="q6-day"
                    aria-label={label}
                    aria-pressed={selectedDay === index + 1}
                    onClick={() => setSelectedDay(index + 1)}
                    style={
                      {
                        '--usage-intensity': value ? Math.max(0.2, value / 60) : 0.06,
                      } as CSSProperties
                    }
                  />
                </Tooltip>
              );
            })}
          </div>,
          <span className="q6-muted">
            11 月 {selectedDay} 日 · {(data[selectedDay - 24] ?? 0) * 1000} token；仅样例记录。
          </span>,
        )}
        {group(
          '每日用量',
          <div
            className="q6-chart"
            role="img"
            aria-label="近七天 token 趋势；可从上方活跃记录逐日查看数值"
          >
            {data.map((value, index) => (
              <div
                key={index}
                className="q6-bar"
                style={{ height: `${value}%` }}
                title={`第 ${index + 1} 天：${value * 1000} token`}
              />
            ))}
          </div>,
          <div className="q6-toolbar q6-muted">
            <span>周一</span>
            <span>周日</span>
          </div>,
        )}
        {group(
          '模型与来源',
          table(
            ['模型', '来源', '输入 token', '输出 token'],
            [
              ['本机文本模型', '本机服务', '120,000', '30,000'],
              ['通用模型', '自定义来源', '64,000', '16,000'],
            ],
          ),
        )}
        <div className="q6-toolbar">
          <Typography.Text type="secondary">2 次运行用量未知 · 时区：跟随系统</Typography.Text>
          {button('导出 CSV')}
        </div>
      </div>
    </PreviewBody>
  );
}
export function ModelImportPreview({ state }: PreviewProps) {
  const [open, setOpen] = useState(true);
  const [step, setStep] = useState(0);
  return (
    <div className="q6-stack">
      {group(
        '已配置来源',
        row(
          '本机服务',
          'HTTP 兼容端点 · 已配置',
          <Switch defaultChecked aria-label="启用本机服务" />,
        ),
        row('自定义来源', '2 个模型 · 连接尚未检测', button('检查连接')),
      )}
      {button('从本机应用导入', () => setOpen(true))}
      <Modal
        open={open}
        width={650}
        title="从本机应用导入来源"
        onCancel={() => setOpen(false)}
        footer={
          <Space>
            {button('取消', () => setOpen(false))}
            {button(
              step === 0 ? '检查所选来源' : '保存导入草稿',
              () => (step === 0 ? setStep(1) : setOpen(false)),
              true,
            )}
          </Space>
        }
      >
        <div className="q6-stack">
          <PreviewBody state={state} empty="没有找到可导入的配置">
            {step === 0 ? (
              <Checkbox.Group
                defaultValue={['source-a']}
                options={[
                  { label: '本机服务配置 · 静态 JSON', value: 'source-a' },
                  { label: '编辑器配置 · 格式暂不支持', value: 'source-b', disabled: true },
                ]}
              />
            ) : (
              <>
                {table(
                  ['来源', '端点', '模型', '凭据'],
                  [['本机服务配置', 'http://127.0.0.1:11434', '本机文本模型', '存在，未选择迁入']],
                )}
                <Checkbox>同时迁入此来源的 API 密钥</Checkbox>
              </>
            )}
            {note('只读检查配置，不执行来源程序，不转移登录会话。密钥不会出现在预览中。')}
          </PreviewBody>
        </div>
      </Modal>
    </div>
  );
}
export function MigrationPreview({ state }: PreviewProps) {
  const [step, setStep] = useState(0);
  return (
    <PreviewBody state={state} empty="尚未选择迁移来源">
      <div className="q6-stack">
        {group(
          '本机迁移',
          row('来源文件', '设置备份.json · 本机只读副本', button('重新选择')),
          row(
            '目标范围',
            '当前用户；已有设置默认保留。',
            <Select
              aria-label="迁移目标"
              defaultValue="current"
              options={[{ value: 'current', label: '当前电脑' }]}
            />,
          ),
        )}
        {table(
          ['迁移项目', '来源', '本机情况', '处理方式'],
          [
            ['模型来源', '2 项', '存在同名来源', '保留本机'],
            ['导出位置', '1 项', '尚未设置', '复制'],
            ['任务历史', '3 项', '独立副本', '需选择工作区'],
          ],
          true,
        )}
        <Checkbox>允许迁入已明确选择的密钥</Checkbox>
        {step
          ? note(
              '样例结果：已复制导出偏好；任务历史等待目标工作区。此操作未写入真实存储。',
              'warning',
            )
          : note('逐项处理；取消将停止后续项目，已完成项不会自动撤回。')}
        <Space>
          {button('返回选择来源', () => setStep(0))}
          {button(step ? '仅重试未完成项' : '开始迁移', () => setStep(1), true)}
        </Space>
      </div>
    </PreviewBody>
  );
}
export function AboutPreview({ state }: PreviewProps) {
  const [open, setOpen] = useState(false);
  return (
    <PreviewBody state={state}>
      <div className="q6-stack">
        {group(
          '桌面应用',
          row('当前版本', '开发预览 · 当前电脑', button('组件与许可')),
          row(
            '本地更新包',
            'desktop-update.pkg · 已完成摘要和离线签名检查（样例）',
            button('核对安装条件', () => setOpen(true), true),
          ),
          row('在线更新', '尚未连接发行服务。'),
        )}
        {group(
          '组件与许可',
          table(
            ['组件', '版本', '来源'],
            [
              ['桌面壳', '开发构建', '发行元数据'],
              ['运行服务', '开发构建', '本机实例'],
              ['界面组件', '开发构建', '随包许可'],
            ],
          ),
        )}
        <Modal
          open={open}
          title="本地更新检查"
          width={600}
          onCancel={() => setOpen(false)}
          footer={button('关闭', () => setOpen(false))}
        >
          <div className="q6-stack">
            {table(
              ['检查项', '结果'],
              [
                ['完整性', '摘要一致'],
                ['真实性', '发行方离线签名有效'],
                ['兼容性', '当前系统与架构匹配'],
                ['安装桥', '尚未连接'],
              ],
            )}
            {note('安装能力尚未连接，当前不能安排安装。', 'warning')}
            <Button type="primary" disabled>
              等待安全时机安装
            </Button>
          </div>
        </Modal>
      </div>
    </PreviewBody>
  );
}
export function DiagnosticsPreview({ state }: PreviewProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('打开本机目录后，部分条目未显示。');
  return (
    <PreviewBody state={state}>
      <div className="q6-stack">
        {group(
          '本机诊断',
          row(
            '上次退出',
            '上次未正常退出；没有足够证据判定为崩溃。',
            button('查看记录', () => setOpen(true)),
          ),
          row(
            '诊断材料',
            '包含组件状态和脱敏日志，不包含会话正文与文件内容。',
            button('预览诊断', () => setOpen(true), true),
          ),
          row('诊断上传', '尚未连接；仅保存本地文件。'),
        )}
        {group(
          '帮助',
          row('本机导入限制', '支持的格式、来源范围与损失说明。', button('阅读')),
          row('维护与恢复', '备份、撤销安排及恢复失败的处理。', button('阅读')),
        )}
        {group(
          '反馈材料',
          <Input.TextArea
            aria-label="问题摘要与复现步骤"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={4}
          />,
          <Checkbox>附上已检查的脱敏诊断材料</Checkbox>,
          button('导出反馈草稿'),
        )}
        <Modal
          open={open}
          width={680}
          title="核对本机诊断材料"
          onCancel={() => setOpen(false)}
          footer={
            <Space>
              {button('取消', () => setOpen(false))}
              {button('导出本地文件', () => setOpen(false), true)}
            </Space>
          }
        >
          <div className="q6-stack">
            {table(
              ['范围', '内容', '大小'],
              [
                ['组件状态', '版本与就绪情况', '2 KiB'],
                ['脱敏日志', '最近错误摘要', '8 KiB'],
                ['已排除', '正文、提示词、密钥、文件内容', '—'],
              ],
            )}
            <Checkbox defaultChecked>已核对材料范围</Checkbox>
            {note('仅生成本机材料，不上传、不创建远程诊断编号。')}
          </div>
        </Modal>
      </div>
    </PreviewBody>
  );
}
