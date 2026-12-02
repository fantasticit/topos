/** 仅供离线 gallery；控件从预览承载器注入，不调用真实服务。 */
const TITLE = '技能',
  DESCRIPTION = '本机目录、阅读与版本差异',
  PLACEMENT = 'collection';
export function createPreview(kit) {
  return {
    title: TITLE,
    description: DESCRIPTION,
    placement: PLACEMENT,
    Component: (props) => kit.React.createElement(Preview, { ...props, kit }),
  };
}
function Preview({ state, kit }) {
  const { React, antd, ui, button, note } = kit;
  const h = React.createElement;
  const [query, setQuery] = React.useState('');
  const [tab, setTab] = React.useState('local');
  const [detail, setDetail] = React.useState(false);
  const [diff, setDiff] = React.useState(false);
  const items = ['接口检查', '文档整理', '变更评审'].filter((item) => item.includes(query));
  const collectionStatus = items.length ? 'ready' : 'no-results';
  return h(
    ui.CollectionShell,
    {
      title: TITLE,
      headingPresentation: 'hidden',
      searchPresentation: 'expandable',
      query,
      onQuery: setQuery,
      segments: {
        label: '资源类别',
        value: 'skills',
        onChange: () => undefined,
        items: [
          { id: 'plugins', label: '插件', disabled: true },
          { id: 'skills', label: '技能' },
        ],
      },
      tabs: {
        label: '技能来源',
        value: tab,
        onChange: setTab,
        items: [
          { id: 'local', label: '本地' },
          { id: 'catalog', label: '离线目录' },
        ],
      },
      actions: button('导入本机技能', () => setDetail(true)),
      tabActions: h(antd.Select, {
        'aria-label': '技能范围',
        defaultValue: 'user',
        options: [
          { value: 'user', label: '当前用户' },
          { value: 'workspace', label: '当前工作区' },
        ],
      }),
      status: state === 'main' || state === 'disconnected' ? collectionStatus : state,
      empty: {
        title: '尚未添加技能',
        description: '选择本机来源，保留来源与版本信息。',
        action: button('选择本机来源', () => setDetail(true), true),
      },
      error: { message: '目录读取失败，请检查来源。', retry: () => setQuery('') },
      layout: 'rows',
      detail: detail
        ? {
            onBack: () => setDetail(false),
            content: h(SkillDetail, { kit, diff, setDiff }),
          }
        : undefined,
    },
    h(
      'div',
      { className: 'q6-stack' },
      state === 'disconnected' ? note('在线目录未连接，保留本机阅读与克隆。') : null,
      ...items.map((name) =>
        h(
          'div',
          { className: 'q6-toolbar', key: name },
          h(
            'div',
            null,
            h('strong', null, name),
            h('p', { className: 'q6-muted' }, '本机目录 · 1.1.0 · 独立副本'),
          ),
          button('阅读', () => setDetail(true)),
        ),
      ),
    ),
  );
}
function PreviewDialog({ kit, diff, setDiff }) {
  const { React, antd, button, note, table } = kit;
  const h = React.createElement;
  return h(
    antd.Modal,
    {
      open: diff,
      width: 740,
      title: '核对新版差异',
      onCancel: () => setDiff(false),
      footer: h(
        antd.Space,
        null,
        button('保留本机', () => setDiff(false)),
        button('另存新版副本', () => setDiff(false), true),
      ),
    },
    h(
      'div',
      { className: 'q6-stack' },
      note('本机副本已有修改，不会直接覆盖。', 'warning'),
      table(
        ['文件', '本机修改', '新版变化'],
        [
          ['SKILL.md', '增加项目约束', '新增取消处理'],
          ['checklist.md', '未修改', '增加恢复步骤'],
        ],
      ),
      note('固定引用继续使用原快照；另存会分配独立身份。'),
    ),
  );
}
function SkillDetail({ kit, diff, setDiff }) {
  const { React, antd, button, table } = kit;
  const h = React.createElement;
  return h(
    'div',
    { className: 'q6-stack' },
    h('h2', { className: 'q6-title' }, '接口检查'),
    h('p', { className: 'q6-muted' }, '当前用户 · 本机目录 · 1.1.0 · MIT'),
    h(antd.Tabs, {
      items: [
        {
          key: 'read',
          label: '正文',
          children: h(
            antd.Typography,
            { className: 'q6-text' },
            h('h3', null, '检查接口边界'),
            h('p', null, '先确认输入、输出与作用域，再逐项核对失败、取消和恢复行为。'),
            h('h3', null, '验收顺序'),
            h(
              'ol',
              null,
              h('li', null, '检查真实入口与调用者。'),
              h('li', null, '核对来源摘要与版本。'),
              h('li', null, '记录不能自动恢复的情况。'),
            ),
          ),
        },
        {
          key: 'versions',
          label: '版本',
          children: table(
            ['版本', '来源', '差异'],
            [
              ['1.1.0', '本地副本', '存在本机修改'],
              ['1.2.0', '离线目录', '新增取消路径说明'],
            ],
          ),
        },
      ],
    }),
    button('查看新版差异', () => setDiff(true), true),
    h(PreviewDialog, { kit, diff, setDiff }),
  );
}
