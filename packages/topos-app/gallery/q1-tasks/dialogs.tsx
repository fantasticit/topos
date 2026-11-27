import { Alert, Button, Checkbox, Input, Radio, Space, Switch, Tag, Tree } from 'antd';
import { useState } from 'react';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { ANSWERS, QUESTIONS, type PreviewState, type PreviewFork } from './fixtures.js';
import { PreviewContent } from './preview-state.js';
export function ConversationDialog(props: {
  scene: string;
  state: PreviewState;
  onClose: () => void;
  fork?: PreviewFork;
  rewindIndex: number;
  onForkCreated: (fork: PreviewFork) => void;
}) {
  const [notice, setNotice] = useState('');
  const [muted, setMuted] = useState(false);
  const [selected, setSelected] = useState(true);
  const [branch, setBranch] = useState('current');
  const titles: Record<string, string> = {
    branches: '任务分支',
    rewind: '回退到这条提问',
    image: '复制为图片',
    controls: '任务控制',
    recovery: '恢复中断任务',
  };
  if (props.scene === 'fork') {
    return (
      <ForkDialog
        state={props.state}
        fork={props.fork ?? { index: 2, role: 'user' }}
        onClose={props.onClose}
        onCreate={props.onForkCreated}
      />
    );
  }
  const title = titles[props.scene];
  if (title === undefined) {
    return null;
  }
  const submit = () => setNotice('已完成本地预览操作，未修改真实任务。');
  return (
    <AppModal
      open
      title={title}
      width={
        ({ branches: 620, image: 720, rewind: 560 } as Record<string, number>)[props.scene] ?? 460
      }
      onCancel={props.onClose}
      footer={
        <Space>
          <Button onClick={props.onClose}>取消</Button>
          <Button
            type="primary"
            disabled={props.state !== 'main' || (props.scene === 'recovery' && !selected)}
            onClick={submit}
          >
            {(
              {
                rewind: '仅回退对话',
                image: '复制图片',
                recovery: '继续所选任务',
                branches: '打开所选分支',
              } as Record<string, string>
            )[props.scene] ?? '完成'}
          </Button>
        </Space>
      }
    >
      <PreviewContent
        state={props.state}
        empty={props.scene === 'recovery' ? '没有需要恢复的中断任务' : '暂无可用内容'}
        retry={() => setNotice('已重新载入本地样例。')}
      >
        {props.scene === 'branches' ? (
          <>
            <p className="q1-muted">各分支独立保留后续对话；切换不会停止当前任务。</p>
            <Tree
              blockNode
              defaultExpandAll
              selectedKeys={[branch]}
              onSelect={(keys) => setBranch(String(keys[0] ?? 'current'))}
              treeData={[
                {
                  key: 'root',
                  title: '整理上线检查项',
                  children: [
                    {
                      key: 'current',
                      title: (
                        <Space>
                          补充验证方法<Tag>当前分支</Tag>
                        </Space>
                      ),
                    },
                    { key: 'alternative', title: '改用分阶段发布安排' },
                  ],
                },
              ]}
            />
            <div className="q1-divider" />
            <Checkbox>打开分支时定位到分叉处</Checkbox>
          </>
        ) : null}
        {props.scene === 'rewind' ? (
          <>
            <p>将移除“{QUESTIONS[props.rewindIndex]}”这条提问及之后的对话，前面的对话保留。</p>
            <div className="q1-impact">
              <strong>对话范围</strong>
              <span>
                {QUESTIONS.length - props.rewindIndex} 条提问 ·{' '}
                {QUESTIONS.length - props.rewindIndex} 条回答
              </span>
            </div>
            <Alert
              type="info"
              showIcon
              title="文件恢复未连接"
              description="本次仅回退对话。工作区文件保持当前内容。"
            />
            <Checkbox disabled className="q1-gap">
              同时恢复文件
            </Checkbox>
            <p className="q1-muted">启用可用的文件恢复能力后，需重新预览并确认文件范围。</p>
          </>
        ) : null}
        {props.scene === 'image' ? (
          <>
            <div className="q1-toolbar">
              <Radio.Group
                defaultValue="answer"
                optionType="button"
                options={[
                  { value: 'answer', label: '仅回答' },
                  { value: 'turn', label: '包含提问' },
                ]}
              />
              <Checkbox defaultChecked>显示来源标题</Checkbox>
            </div>
            <div className="q1-image-paper">
              <strong>上线检查 · 验证安排</strong>
              <MarkdownBody live={false} text={ANSWERS[2]!} />
              <small>梅莉 · 本地导出预览</small>
            </div>
            <p className="q1-muted">仅生成本地图片。在线分享未连接；预览不写系统剪贴板。</p>
          </>
        ) : null}
        {props.scene === 'controls' ? (
          <>
            <SettingsGroup title="任务通知">
              <SettingsRow title="静音此任务" description="不发送完成提醒；待确认与未读仍然保留。">
                <Switch aria-label="静音此任务" checked={muted} onChange={setMuted} />
              </SettingsRow>
            </SettingsGroup>
            <SettingsGroup title="本轮可用能力">
              <SettingsRow title="上下文补充" description="仅对当前任务生效。">
                <Checkbox defaultChecked aria-label="启用上下文补充" />
              </SettingsRow>
              <SettingsRow title="内容检查" description="来源当前不可用，保留原配置。">
                <Checkbox disabled aria-label="启用内容检查" />
              </SettingsRow>
            </SettingsGroup>
          </>
        ) : null}
        {props.scene === 'recovery' ? (
          <>
            <p className="q1-muted">继续将创建一条新输入。未确认接收状态的运行不会自动重发。</p>
            <Checkbox checked={selected} onChange={(e) => setSelected(e.target.checked)}>
              选择可继续的任务
            </Checkbox>
            <div className="q1-recovery-row">
              <Checkbox
                checked={selected}
                onChange={(e) => setSelected(e.target.checked)}
                aria-label="选择补齐交付验收记录"
              />
              <div>
                <strong>补齐交付验收记录</strong>
                <p>产品交付 · 运行已中断，可核对后继续</p>
              </div>
            </div>
            <div className="q1-recovery-row">
              <Checkbox disabled aria-label="检查恢复流程，接收状态未知" />
              <div>
                <strong>检查恢复流程</strong>
                <p>接收状态未知，请先打开任务核对</p>
              </div>
              <Tag>需核对</Tag>
            </div>
            <Input.TextArea aria-label="继续时的补充说明" placeholder="补充说明（可选）" rows={2} />
          </>
        ) : null}
      </PreviewContent>
      {notice ? (
        <p className="q1-muted" role="status">
          {notice}
        </p>
      ) : null}
    </AppModal>
  );
}

function ForkDialog(props: {
  state: PreviewState;
  fork: PreviewFork;
  onClose: () => void;
  onCreate: (fork: PreviewFork) => void;
}) {
  const isQuestion = props.fork.role === 'user';
  return (
    <AppModal
      open
      title="从这条消息分叉"
      width={560}
      onCancel={props.onClose}
      footer={
        <Space>
          <Button onClick={props.onClose}>取消</Button>
          <Button
            type="primary"
            disabled={props.state !== 'main'}
            onClick={() => props.onCreate(props.fork)}
          >
            创建并打开分支
          </Button>
        </Space>
      }
    >
      <PreviewContent state={props.state} empty="找不到该消息，原任务保持不变。">
        <p>原任务保持不变，新分支拥有独立的后续对话。</p>
        <div className="q1-impact">
          <strong>复制范围</strong>
          <span>{isQuestion ? '这条提问之前的完整对话' : '这条回答所在轮次的完整对话'}</span>
        </div>
        <label>分叉起点</label>
        <p>{QUESTIONS[props.fork.index]}</p>
        {isQuestion ? (
          <>
            <label htmlFor="q1-fork-draft">新分支将预填此提问</label>
            <Input.TextArea
              id="q1-fork-draft"
              readOnly
              value={QUESTIONS[props.fork.index]}
              rows={3}
            />
          </>
        ) : (
          <p className="q1-muted">复制到该轮结束，新分支输入框保持为空。</p>
        )}
        <p className="q1-muted">不继承临时授权，不启动模型，也不恢复文件。</p>
      </PreviewContent>
    </AppModal>
  );
}
