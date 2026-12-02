import { Button, Dropdown, Input, Space, Tooltip } from 'antd';
import {
  Copy,
  SlidersHorizontal,
  ChevronDown as CaretDown,
  Ellipsis as DotsThree,
  GitBranch,
  PenLine as PencilSimple,
  RotateCcw as ArrowCounterClockwise,
  Volume2 as SpeakerHigh,
  Image,
  Trash2 as Trash,
} from '@topos/ui/icons.js';
import { useState, useLayoutEffect, type ReactNode } from 'react';
import { UserMessage } from '@/features/conversation/ui/transcript/UserMessage.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { ProductAvatar } from '@/shared/ui/ProductAvatar.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';
import transcript from '@/features/conversation/ui/transcript/app-transcript.module.css';
import {
  ANSWERS,
  MODELS,
  QUESTIONS,
  WORKSPACES,
  type PreviewState,
  type PreviewFork,
} from './fixtures.js';
import { PreviewContent } from './preview-state.js';
export function Conversation(props: {
  scene: string;
  state: PreviewState;
  onScene: (scene: string) => void;
  contribution?: ReactNode;
  onFork: (fork: PreviewFork) => void;
  onRewind: (index: number) => void;
  forkResult?: PreviewFork;
}) {
  const [edit, setEdit] = useState(new URLSearchParams(location.search).get('action') === 'edit');
  useLayoutEffect(() => {
    if (props.scene === 'history') {
      document.getElementById('turn-2')?.scrollIntoView({ block: 'start' });
    }
  }, [props.scene]);
  const [draft, setDraft] = useState(QUESTIONS[2]!);
  const [savedText, setSavedText] = useState(QUESTIONS[2]!);
  const visibleQuestions =
    props.forkResult === undefined
      ? QUESTIONS
      : QUESTIONS.slice(
          0,
          props.forkResult.index + (props.forkResult.role === 'assistant' ? 1 : 0),
        );
  const [menu, setMenu] = useState(
    props.scene === 'history' && new URLSearchParams(location.search).get('action') === null,
  );
  const [notice, setNotice] = useState('');
  const [deletedQuestions, setDeletedQuestions] = useState<number[]>([]);
  const [deleteIndex, setDeleteIndex] = useState(2);
  const [deleteType, setDeleteType] = useState<'question' | 'answer'>('question');
  const [deletedAnswers, setDeletedAnswers] = useState<number[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(
    new URLSearchParams(location.search).get('action') === 'delete',
  );
  const [nav, setNav] = useState(0);
  const actions = [
    { key: 'edit', label: '编辑并重新发送', icon: <PencilSimple /> },
    { key: 'branches', label: '从这里分叉', icon: <GitBranch /> },
    { key: 'rewind', label: '回退到这里', icon: <ArrowCounterClockwise /> },
    { type: 'divider' as const },
    { key: 'delete', label: '删除消息', danger: true, icon: <Trash /> },
  ];
  const select = (key: string) => {
    setMenu(false);
    if (key === 'edit') {
      setDraft(savedText);
      setEdit(true);
      return;
    }
    if (key === 'delete') {
      setConfirmDelete(true);
      return;
    }
    props.onScene(key);
  };
  return (
    <div className="q1-conversation">
      <div className="q1-transcript" aria-label="任务对话">
        <PreviewContent
          state={props.state}
          empty="此任务还没有对话。请在下方描述需要完成的工作。"
          retry={() => setNotice('已重新载入本地预览。')}
        >
          {visibleQuestions.map((question, i) => (
            <section className="q1-turn" id={`turn-${i}`} key={question}>
              {deletedQuestions.includes(i) ? null : (
                <div className={transcript.userTurn}>
                  {edit && i === 2 ? (
                    <div className="q1-edit">
                      <label htmlFor="q1-edit-message">编辑消息</label>
                      <Input.TextArea
                        id="q1-edit-message"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        autoSize={{ minRows: 3, maxRows: 8 }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setEdit(false);
                          }
                        }}
                      />
                      <p>附件保持不变；重新发送将替换此提问之后的对话。</p>
                      <Space>
                        <Button onClick={() => setEdit(false)}>取消</Button>
                        <Button
                          type="primary"
                          onClick={() => {
                            setEdit(false);
                            setSavedText(draft);
                            setNotice('修改已保存在本地预览，未发送模型请求。');
                          }}
                        >
                          保存并重新发送
                        </Button>
                      </Space>
                    </div>
                  ) : (
                    <>
                      <div className={transcript.userBubble}>
                        <UserMessage text={i === 2 ? savedText : question} />
                      </div>
                      <div className="q1-message-actions">
                        <Tooltip title="复制消息">
                          <Button
                            type="text"
                            icon={<Copy size={15} />}
                            aria-label="复制消息"
                            onClick={() => setNotice('已选择复制消息；预览不写系统剪贴板。')}
                          />
                        </Tooltip>
                        <Dropdown
                          menu={{
                            items:
                              i === 2 ? actions : actions.filter((item) => item.key !== 'edit'),
                            onClick: ({ key }) => {
                              setDeleteIndex(i);
                              setDeleteType('question');
                              if (key === 'branches') {
                                props.onFork({ index: i, role: 'user' });
                              } else if (key === 'rewind') {
                                props.onRewind(i);
                              } else {
                                select(key);
                              }
                            },
                          }}
                          trigger={['click']}
                          {...(i === 2 ? { open: menu } : {})}
                          {...(i === 2 ? { onOpenChange: setMenu } : {})}
                        >
                          <Button
                            type="text"
                            aria-label="消息操作"
                            icon={<DotsThree size={20} />}
                          />
                        </Dropdown>
                        <span>09:{10 + i * 5}</span>
                      </div>
                    </>
                  )}
                </div>
              )}
              {deletedAnswers.includes(i) ? null : (
                <article className={transcript.assistant}>
                  <div className="q1-author">
                    <ProductAvatar className="q1-avatar" />
                    <span>梅莉</span>
                  </div>
                  <MarkdownBody live={false} text={ANSWERS[i]!} />
                  <Space className="q1-message-actions">
                    <Dropdown
                      trigger={['click']}
                      menu={{
                        items: [
                          { key: 'branches', label: '从这轮结束处分叉', icon: <GitBranch /> },
                          { key: 'image', label: '复制为图片', icon: <Image /> },
                          {
                            key: 'speech',
                            label: '朗读（语音能力未连接）',
                            icon: <SpeakerHigh />,
                            disabled: true,
                          },
                          { key: 'delete', label: '删除这轮回答', danger: true, icon: <Trash /> },
                        ],
                        onClick: ({ key }) => {
                          setDeleteIndex(i);
                          setDeleteType('answer');
                          if (key === 'branches') {
                            props.onFork({ index: i, role: 'assistant' });
                          } else {
                            select(key);
                          }
                        },
                      }}
                    >
                      <Button type="text" aria-label="回答操作" icon={<DotsThree size={20} />} />
                    </Dropdown>
                    <Button
                      type="text"
                      icon={<Image size={15} />}
                      onClick={() => props.onScene('image')}
                    >
                      复制为图片
                    </Button>
                  </Space>
                </article>
              )}
            </section>
          ))}
        </PreviewContent>
      </div>
      {props.scene === 'navigation' ? (
        <nav className="q1-nav-rail" aria-label="提问导航">
          {QUESTIONS.map((q, i) => (
            <Tooltip
              key={q}
              title={
                <>
                  <strong>{q}</strong>
                  <p>{ANSWERS[i]!.replace(/[#|]/gu, '').slice(0, 80)}</p>
                </>
              }
              placement="left"
            >
              <Button
                type={nav === i ? 'primary' : 'text'}
                aria-label={`定位到第 ${i + 1} 轮提问`}
                aria-current={nav === i ? 'location' : undefined}
                onClick={() => {
                  setNav(i);
                  document
                    .getElementById(`turn-${i}`)
                    ?.scrollIntoView({ block: 'start', behavior: 'instant' });
                }}
              >
                {i + 1}
              </Button>
            </Tooltip>
          ))}
        </nav>
      ) : null}
      <div className="q1-composer">
        <div role="status">{notice}</div>
        {props.contribution}
        <AppComposer
          pendingPrompt={
            props.forkResult?.role === 'user' ? (QUESTIONS[props.forkResult.index] ?? '') : ''
          }
          placement="transcript"
          workspaceId="preview-project"
          sandboxMode="read-only"
          workspaces={WORKSPACES}
          models={MODELS}
          currentModelId="preview-text"
          onSelectModel={() => undefined}
          dispatch={() => undefined}
          onSend={() => setNotice('此为本地界面预览，未创建真实输入。')}
          toolbarAddons={
            <Dropdown
              trigger={['click']}
              menu={{
                items: [
                  { key: 'controls', label: '通知与本轮能力' },
                  { key: 'recovery', label: '恢复中断任务' },
                ],
                onClick: ({ key }) => props.onScene(key),
              }}
            >
              <Button type="text" size="small" icon={<SlidersHorizontal size={16} />}>
                任务控制 <CaretDown size={12} />
              </Button>
            </Dropdown>
          }
        />
      </div>
      <AppModal
        open={confirmDelete}
        title={deleteType === 'question' ? '删除此提问？' : '删除这轮回答？'}
        width={420}
        onCancel={() => setConfirmDelete(false)}
        footer={
          <Space>
            <Button autoFocus onClick={() => setConfirmDelete(false)}>
              取消
            </Button>
            <Button
              danger
              onClick={() => {
                setConfirmDelete(false);
                if (deleteType === 'answer') {
                  setDeletedAnswers([...deletedAnswers, deleteIndex]);
                } else {
                  setDeletedQuestions([...deletedQuestions, deleteIndex]);
                }
                setNotice('仅在本地预览中移除所选消息，真实历史未修改。');
              }}
            >
              删除消息
            </Button>
          </Space>
        }
      >
        <p>
          {deleteType === 'question'
            ? '仅移除此提问，保留回答及其他轮次；不会删除文件。'
            : '移除此提问所属轮次的回答和输出，保留提问及其他轮次；不会删除文件。'}
        </p>
      </AppModal>
    </div>
  );
}
