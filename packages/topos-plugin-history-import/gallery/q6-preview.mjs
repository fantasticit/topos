/** 仅供离线 gallery；控件从预览承载器注入，不调用真实服务。 */
const TITLE = '任务导入',
  DESCRIPTION = '其他工具历史的独立副本',
  PLACEMENT = 'settings';
export function createPreview(kit) {
  return {
    title: TITLE,
    description: DESCRIPTION,
    placement: PLACEMENT,
    Component: (props) => kit.React.createElement(Preview, { ...props, kit }),
  };
}
function Preview({ state, kit }) {
  const { React, antd, button, row, group, note, table, PreviewBody } = kit;
  const h = React.createElement;
  const [source, setSource] = React.useState('claude');
  const [selected, setSelected] = React.useState(false);
  const [detail, setDetail] = React.useState(false);
  const [target, setTarget] = React.useState('review');
  const sources = ['Claude Code', 'Codex', 'Pi', 'Cursor CLI', 'Qwen Code', 'Gemini CLI'];
  return h(
    'div',
    { className: 'q6-stack' },
    h(antd.Tabs, {
      defaultActiveKey: 'other',
      items: [
        {
          key: 'native',
          label: '梅莉任务文件',
          children: note('导入版本化任务文件，生成独立副本。'),
        },
        {
          key: 'other',
          label: '其他工具历史',
          children: h(
            'div',
            { className: 'q6-stack' },
            group(
              '导入来源',
              row(
                '来源工具',
                '只读取你明确选择的本机目录。',
                h(antd.Select, {
                  'aria-label': '来源工具',
                  value: source,
                  style: { minWidth: 160 },
                  onChange: setSource,
                  options: sources.map((label, index) => ({
                    value: ['claude', 'codex', 'pi', 'cursor', 'qwen', 'gemini'][index],
                    label,
                  })),
                }),
              ),
              row('授权目录', '产品研发 / 历史；不扫描其他位置。', button('重新选择目录')),
            ),
            h(
              PreviewBody,
              { state, empty: '所选目录中没有可导入记录' },
              table(
                ['历史记录', '格式', '消息', '状态'],
                [
                  ['接口评审', 'JSONL', '12 条', '可预览'],
                  ['实现核对', 'JSONL', '8 条', '可预览'],
                  ['旧格式记录', '压缩格式', '未知', '暂不支持'],
                ],
                true,
              ),
              h(
                'div',
                { className: 'q6-toolbar' },
                h(
                  antd.Checkbox,
                  { checked: selected, onChange: (event) => setSelected(event.target.checked) },
                  '仅导入选中的历史',
                ),
                button('预览消息', () => setDetail(true), true),
              ),
              note('工具结果仅保存为证据文本；不迁移执行权限、登录状态或运行队列。'),
            ),
          ),
        },
      ],
    }),
    h(PreviewDialog, { kit, detail, setDetail, target, setTarget }),
  );
}
function PreviewDialog({ kit, detail, setDetail, target, setTarget }) {
  const { React, antd, button, note, table } = kit;
  const h = React.createElement;
  return h(
    antd.Modal,
    {
      open: detail,
      width: 760,
      title: '导入独立任务副本',
      onCancel: () => setDetail(false),
      footer: h(
        antd.Space,
        null,
        button('返回列表', () => setDetail(false)),
        button(
          '确认操作',
          () => {
            setDetail(false);
          },
          true,
        ),
      ),
    },
    h(
      'div',
      { className: 'q6-stack' },
      h(antd.Select, {
        'aria-label': '目标工作区',
        value: target,
        onChange: setTarget,
        options: [
          { value: 'review', label: '产品研发' },
          { value: 'other', label: '资料工作区' },
        ],
      }),
      table(
        ['角色', '消息预览'],
        [
          ['用户', '请核对接口边界与失败路径。'],
          ['助手', '已整理三项需要验证的行为。'],
          ['来源证据', '读取文件的工具结果；不可执行。'],
        ],
      ),
      note('附件未选择；思考过程和来源运行状态不迁入。导入后需重新选择模型与授权。'),
      h('p', { className: 'q6-muted' }, '预览操作不会创建真实任务。'),
    ),
  );
}
