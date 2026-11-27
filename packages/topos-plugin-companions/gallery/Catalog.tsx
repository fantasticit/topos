import { useState } from 'react';
import { Alert, Button, Checkbox, Form, Input, Space } from 'antd';
import { FileArrowUp } from '@phosphor-icons/react';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { PARTNERS, type Screen, type ViewState } from './fixtures.js';
import { CompanionAvatar } from './CompanionAvatar.js';
import { StateView } from './StateView.js';
import styles from './preview.module.css';

export function Catalog({
  screen,
  state,
  reset,
  navigate,
  onCreate,
}: {
  screen: 'roster' | 'import';
  state: ViewState;
  reset: () => void;
  navigate: (screen: Screen) => void;
  onCreate: () => void;
}) {
  const [query, setQuery] = useState('');
  return (
    <div className={styles.page ?? ''}>
      <header className={styles.header ?? ''}>
        <h1>{screen === 'roster' ? '伙伴' : '从本机导入'}</h1>
        <Space>
          <Button onClick={() => navigate('main')}>返回主对话</Button>
          {screen === 'roster' ? (
            <Button type="primary" onClick={onCreate}>
              新建伙伴
            </Button>
          ) : null}
        </Space>
      </header>
      <div className={styles.settingsScroll ?? ''}>
        <div className={styles.settings ?? ''}>
          {(state === 'ready' || state === 'disconnected') && screen === 'import' ? (
            <ImportPreview />
          ) : null}
          {(state === 'ready' || state === 'disconnected') && screen === 'roster' ? (
            <>
              <div className={styles.pageHeading ?? ''}>
                <p>角色定义与伙伴独立保存，创建后可分别调整。</p>
                <Input.Search
                  aria-label="搜索伙伴"
                  placeholder="搜索伙伴"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  className={styles.search ?? ''}
                />
              </div>
              <SettingsGroup title="本机伙伴" description="打开主对话，或查看角色与能力配置。">
                {PARTNERS.filter((item) => item.name.includes(query)).map((partner) => (
                  <SettingsRow
                    key={partner.id}
                    title={
                      <Space>
                        <CompanionAvatar name={partner.name} size={32} />
                        {partner.name}
                      </Space>
                    }
                    description={partner.description}
                  >
                    <Space>
                      <Button onClick={() => navigate('profile')}>资料</Button>
                      <Button type="primary" onClick={() => navigate('main')}>
                        打开对话
                      </Button>
                    </Space>
                  </SettingsRow>
                ))}
              </SettingsGroup>
              {PARTNERS.some((item) => item.name.includes(query)) ? null : (
                <StateView state="empty" reset={() => setQuery('')} emptyTitle="没有匹配的伙伴" />
              )}
            </>
          ) : null}
          {state !== 'ready' && state !== 'disconnected' ? (
            <StateView
              state={state}
              reset={reset}
              emptyTitle={screen === 'import' ? '选择本机角色文件开始导入' : '还没有伙伴'}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
function ImportPreview() {
  const [selected, setSelected] = useState(true);
  const [name, setName] = useState('文档助理副本');
  const [done, setDone] = useState(false);
  return (
    <>
      <div className={styles.pageHeading ?? ''}>
        <div>
          <h2>导入角色定义</h2>
          <p>先检查内容，再创建独立的本机伙伴。</p>
        </div>
      </div>
      {done ? (
        <Alert
          showIcon
          type="success"
          title="样例导入已确认"
          description="仅更新当前预览，没有写入本机数据。"
        />
      ) : null}
      <SettingsGroup title="本机文件">
        <SettingsRow title="文档协作.json" description="本机角色文件 · 不包含对话与密钥">
          <Button
            icon={<FileArrowUp size={18} />}
            onClick={() => {
              setSelected(true);
              setDone(false);
            }}
          >
            选择样例文件
          </Button>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="内容预览">
        <SettingsRow title="角色名称">
          <span>文档协作</span>
        </SettingsRow>
        <SettingsRow title="角色说明">
          <span>核对文档、整理依据与后续事项</span>
        </SettingsRow>
        <SettingsRow title="技能引用" description="仅导入引用，不自动安装或授权。">
          <span>无</span>
        </SettingsRow>
        <SettingsRow title="对话、记忆和密钥">
          <span>不包含</span>
        </SettingsRow>
      </SettingsGroup>
      <Form layout="vertical">
        <Form.Item label="伙伴名称">
          <Input
            aria-label="导入后的伙伴名称"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Form.Item>
        <Checkbox checked={selected} onChange={(event) => setSelected(event.target.checked)}>
          创建独立的本机伙伴
        </Checkbox>
        <div className={styles.actionRow ?? ''}>
          <Button type="primary" disabled={!selected || !name.trim()} onClick={() => setDone(true)}>
            确认导入
          </Button>
        </div>
      </Form>
    </>
  );
}
