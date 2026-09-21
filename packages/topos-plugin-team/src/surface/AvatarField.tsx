/**
 * **两张表单共用的身份控件**（`topos-agent-identity` D6）。
 *
 * 装着三样东西，共同点是**自定义 Agent 与 Agent 小队两张表单一字不差地各要一份**：
 *
 *  - {@link AvatarField}——头像与名称并排的那一段；
 *  - {@link PromptRows}——「试试这样问我」那几行（原本是 `TeamBuilder.tsx` 的局部件）；
 *  - {@link CatalogSectionHead}——「目录展示」那个分节标题。
 *
 * 抄成两份的代价不是行数：两张表单对同一件事给出两种答案时，屏幕上不会有任何一处
 * 说得出哪一份作数——而这正是「同一类东西用同一套视觉语言」
 * （`rules/ux-design-principles.md` §4.2）要防的形态。
 */
import { Button, Input } from 'antd';
import { Plus, Trash } from '@phosphor-icons/react';
import { useRef, useState, type ReactNode } from 'react';
import { AgentAvatar, useAgentAvatar } from '@topos/ui/agent.js';
import type { AvatarRef } from '@topos/ui/shared/lib/avatar-source.js';

import { initialsOf } from './AgentBadge.js';
import type { AvatarUpload } from './model.js';
import styles from './collaboration-pane.module.css';
import identity from './avatar-field.module.css';

/**
 * 界面这一道认得的三种格式与那条上限（`topos-agent-identity` D4）。
 *
 * **真正的约束在宿主**——工作区目录是用户自己也写得进去的，界面这一道只是即时反馈：
 * 一张 8 MB 的图不必先 base64 再走一趟控制面才被告知太大。两道判的东西不完全相同，
 * 所以宿主拒收时**原样摆出宿主那句话**，不改写成界面自己的说法。
 */
export const AVATAR_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const AVATAR_MAX_BYTES = 512 * 1024;

const AVATAR_HINT = '支持 PNG、JPEG 与 WebP，单张不超过 512 KB；未设置时按名称生成字母头像。';

type AvatarMediaType = (typeof AVATAR_MEDIA_TYPES)[number];

/** 这张图在界面这一道被挡下的理由；过得去回 `undefined`。 */
function rejectionOf(file: File): string | undefined {
  if (!AVATAR_MEDIA_TYPES.includes(file.type as AvatarMediaType)) {
    return '这张图没有上传：头像只支持 PNG、JPEG 与 WebP 三种格式。请转换格式后重新选择。';
  }
  if (file.size > AVATAR_MAX_BYTES) {
    return '这张图没有上传：单张头像不能超过 512 KB。请压缩后重新选择。';
  }
  return undefined;
}

/**
 * 把所选文件读成一条 `data:` URL。
 *
 * **一次读同时给出两样东西**：交给宿主的 base64（逗号之后那一段），与这一格立刻要画
 * 出来的预览。分两次读的话，两者可能不是同一份字节。
 */
function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => {
      reject(new Error('这张图没有上传：本机无法读取所选文件。请换一张图片后重试。'));
    };
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.readAsDataURL(file);
  });
}

/**
 * 那一格里画的是什么：**本地刚选的那张 → 已经设过的那张 → 名字首字**。
 *
 * 抽成具名函数而不是嵌套三元（`no-nested-ternary` 机检），顺带让三档各有一个名字：
 * 这三档与 `AgentFace` 的三档不是一回事——那边第二档是品牌标志，这边是"盘上已有的那张"。
 */
function AvatarFace(props: {
  readonly name: string;
  readonly preview: string | undefined;
  readonly declared: AvatarRef | undefined;
}) {
  if (props.preview !== undefined) {
    return <img className={identity.image} src={props.preview} alt="" />;
  }
  if (props.declared !== undefined) {
    return <AgentAvatar avatar={props.declared} icon="bot" fill />;
  }
  return <>{initialsOf(props.name)}</>;
}

export function AvatarField(props: {
  /** 显示名称。没有头像时这一格画它的首字（D5：不摆"未设头像"那种标记）。 */
  readonly name: string;
  /**
   * 这张头像归谁——自建 Agent 是它的标识，小队是队名。它决定头像落在工作区的哪条
   * 路径上（D2）。**名称还没填时是 `undefined`**，此时不发请求：先传的后果是一张
   * 归属不明的图落进工作区。
   */
  readonly identity?: string | undefined;
  /**
   * 去目录那张头像表里查这一位的键（**专家名**，与卡片那一侧同一个键）。
   *
   * 表单手里只有一条相对路径，没有字节；**字节走目录那条现成的取图路**，
   * 不在这里重复一份引用合成规则——那条规则只住在 `summon-catalog.ts` 一处。
   * 不给即查不到，那一格退回首字母。
   */
  readonly lookup?: string | undefined;
  /** 已经设过的那条相对路径。**`undefined` 即没设过**，「移除」也因此不在场（D6）。 */
  readonly avatar?: string | undefined;
  readonly onUpload: (identity: string, file: AvatarUpload) => Promise<string>;
  /**
   * 新建对象尚无稳定标识时，把所选字节暂存在父表单；给出此回调即延迟到保存时上传。
   * 编辑既有对象时不传，仍按原标识立即上传。
   */
  readonly onPendingChange?: ((file: AvatarUpload | undefined) => void) | undefined;
  readonly onChange: (avatar: string | undefined) => void;
  /** 名称那一格。两张表单各自的标签不同（「显示名称」/「名称」），由调用方给。 */
  readonly children: ReactNode;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string>();
  /*
   * **已经设过的那一张。** 出过一次：`preview` 只在选文件那一下被赋值，`props.avatar`
   * 从头到尾没人读，于是编辑态下脸是首字母、旁边却摆着「移除」——两格对同一件事
   * 给出相反答案。`props.avatar` 被清掉（用户点了移除）时这一格也跟着不算数。
   */
  const declared = useAgentAvatar(props.avatar === undefined ? undefined : props.lookup);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const take = async (file: File | undefined) => {
    if (file === undefined) {
      return;
    }
    const owner = props.identity ?? '';
    if (owner === '' && props.onPendingChange === undefined) {
      setError('头像没有上传：还没有填写名称，无法确定这张头像归谁。请先填写名称后重试。');
      return;
    }
    const rejected = rejectionOf(file);
    if (rejected !== undefined) {
      setError(rejected);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const dataUrl = await readDataUrl(file);
      const upload = {
        mediaType: file.type,
        bytes: dataUrl.slice(dataUrl.indexOf(',') + 1),
      };
      setPreview(dataUrl);
      if (props.onPendingChange !== undefined) {
        props.onPendingChange(upload);
      } else {
        const saved = await props.onUpload(owner, upload);
        props.onChange(saved);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={identity.field}>
      <span
        className={identity.face}
        data-avatar-state={preview === undefined && declared === undefined ? 'letter' : 'image'}
        aria-hidden="true"
      >
        <AvatarFace name={props.name} preview={preview} declared={declared} />
      </span>
      <div className={identity.who}>
        {props.children}
        <div className={identity.links}>
          <Button type="link" size="small" loading={busy} onClick={() => fileRef.current?.click()}>
            上传头像
          </Button>
          {props.avatar === undefined && preview === undefined ? null : (
            <Button
              type="text"
              size="small"
              onClick={() => {
                setPreview(undefined);
                props.onPendingChange?.(undefined);
                props.onChange(undefined);
              }}
            >
              移除
            </Button>
          )}
        </div>
        <small className={identity.hint}>{AVATAR_HINT}</small>
        {error === '' ? null : (
          <small className={identity.error} role="alert">
            {error}
          </small>
        )}
        {/*
         * **选同一张图两次也要再问一遍**：不把 `value` 清回空串的话，第二次选中的还是
         * 那份文件，`change` 一个都不发——用户会以为点了没反应。
         */}
        <input
          ref={fileRef}
          className={identity.file}
          type="file"
          aria-label="选择头像文件"
          accept={AVATAR_MEDIA_TYPES.join(',')}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            void take(file);
          }}
        />
      </div>
    </div>
  );
}

/**
 * 表上那几条示例问题各自的一行。**键不是下标**：下标当键的话，删掉第一行之后
 * React 会把第二行的 DOM 当成第一行复用，光标与输入法组合串位；这里的键在
 * 「添加一条」时发一次，此后跟着那一行走。
 */
export interface PromptRow {
  readonly key: string;
  readonly text: string;
}

let promptSeq = 0;

export function promptRowsOf(texts: readonly string[]): readonly PromptRow[] {
  return texts.map((text) => ({ key: `prompt-${(promptSeq += 1)}`, text }));
}

/**
 * 那几行里真正算数的几条。**逐行 `trim` 再把空的滤掉**：多行输入天生会留下空行
 * （点了「添加一条」没写、或把一条清空了没删），原样交上去，写回盘上就多出几行空的，
 * 而它们此后每一次往返都在。
 */
export function promptTextsOf(rows: readonly PromptRow[]): readonly string[] {
  return rows.flatMap((row) => (row.text.trim() === '' ? [] : [row.text.trim()]));
}

/**
 * 「试试这样问我」那一格（`topos-agent-squad-ux` UX-03）。
 *
 * **它不是标签输入**：那几句是句子——带逗号、带问号、十几二十个字。标签控件把回车
 * 当分隔符、把长句挤成一枚挤扁的 chip，而用户要的是「一条一行，看得清、删得掉」。
 * 隔壁「擅长领域」仍是标签：短词、可枚举，那一格标签是对的。
 *
 * **这里不过滤空行**：空与不空要到保存那一刻才判（{@link promptTextsOf}）。边打字边
 * 把空行抽走的话，用户点完「添加一条」还没来得及打字，那一行就没了。
 */
export function PromptRows(props: {
  readonly rows: readonly PromptRow[];
  readonly onChange: (rows: readonly PromptRow[]) => void;
}) {
  return (
    <div className={styles.promptRows}>
      {props.rows.map((row, index) => (
        <div className={styles.promptRow} data-team-prompt-row={index + 1} key={row.key}>
          <Input
            aria-label={`第 ${index + 1} 条示例问题`}
            value={row.text}
            placeholder="写一句用户可能会问的话"
            onChange={(event) => {
              props.onChange(
                props.rows.map((one) =>
                  one.key === row.key ? { key: one.key, text: event.target.value } : one,
                ),
              );
            }}
          />
          <Button
            type="text"
            aria-label={`删除第 ${index + 1} 条示例问题`}
            icon={<Trash size={14} />}
            onClick={() => {
              props.onChange(props.rows.filter((one) => one.key !== row.key));
            }}
          />
        </div>
      ))}
      <Button
        type="dashed"
        aria-label="添加一条示例问题"
        icon={<Plus size={14} />}
        onClick={() => {
          props.onChange([...props.rows, ...promptRowsOf([''])]);
        }}
      >
        添加一条
      </Button>
    </div>
  );
}

/**
 * 「目录展示」那个分节标题。
 *
 * 上半回答"它是什么、怎么干活"，这条线以下那几格只决定"它在目录里怎么被读到"
 * （D6）。连着排下来时，「主要职责」与那几格看上去是同一件事问了好几遍。
 */
export function CatalogSectionHead() {
  return <h3 className={`${styles.teamInfoSection} ${identity.catalogSection}`}>目录展示</h3>;
}
