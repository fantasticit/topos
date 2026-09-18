import { ARCHIVE_SUFFIXES } from '@topos/core/protocol';
import { Alert, Button, Checkbox } from 'antd';
import { FolderOpen, UploadSimple } from '@phosphor-icons/react';
import { useRef, useState } from 'react';
import { AppModal } from '../../../shared/ui/AppOverlay.js';

import { readFileBase64 } from '@/shared/lib/read-file-base64.js';
import { pickArchivePath } from '../../../platform/desktop/pick-archive.js';
import { pickFolderPath } from '../../../platform/desktop/pick-folder.js';
import {
  archivePlanOf,
  oversizeArchiveMessage,
  unsupportedArchiveMessage,
  type ArchivePlan,
  type InstallSkill,
} from '../model/skill-install.js';
import styles from './skill-installer.module.css';

/**
 * **装一份技能**：上传一个压缩包，或指定本机一个已有目录。
 *
 * 四条规矩，每一条都决定了这个面板长什么样：
 *
 *  1. **后缀不认就当场拒**。判据来自 `@topos/core/protocol` 的同一个 `isArchiveFile`，
 *     与真正解压那一侧一字不差。传完再报错的代价是用户盯着进度条等完了才知道白等。
 *  2. **先说清会装成什么名字**。技能名是模型按名取的那个词，装完才发现叫
 *     `topos-skill-XXXXXX` 已经晚了。
 *  3. **同名不默认覆盖**。技能是用户自己攒的东西——他可能改过里面的正文，而覆盖
 *     之后盘上不留任何痕迹。所以撞名时安装是**关着的**，要他明确勾一下才打开。
 *  4. **失败原样摆出来**。宿主抛的那些消息是专门写给用户看的（「找不到 SKILL.md，
 *     两种拼法与两种位置都试过了」），换成一句"安装失败"等于把下一步一起删掉。
 */
type Pick =
  | { readonly kind: 'archive'; readonly file: File; readonly plan: ArchivePlan }
  | { readonly kind: 'refused'; readonly message: string }
  /**
   * 一条本机路径：目录，或者原生对话框挑出来的压缩包。
   *
   * `plan` 只在挑的是压缩包时算得出来——目录里有哪几份技能，不打开看是不知道的。
   */
  | { readonly kind: 'path'; readonly source: string; readonly plan?: ArchivePlan | undefined };

type Outcome =
  | { readonly kind: 'done'; readonly installed: readonly string[] }
  | { readonly kind: 'failed'; readonly message: string };

export function SkillInstaller(props: {
  open: boolean;
  /** 已经装了哪些。**只用来判撞名**，包里带一批技能时撞名要等宿主拒绝。 */
  installed: readonly string[];
  onInstall: InstallSkill;
  onClose: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pick, setPick] = useState<Pick | undefined>(undefined);
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | undefined>(undefined);

  const reset = (next: Pick | undefined): void => {
    setPick(next);
    setOverwrite(false);
    setOutcome(undefined);
  };

  const takeFile = (files: FileList | null): void => {
    const file = files?.[0];
    if (file === undefined) {
      return;
    }
    const plan = archivePlanOf(file.name, props.installed);
    /*
     * **两道拒绝，顺序不能反。** 后缀不认是"这东西根本装不了"，超限是"这条路
     * 塞不下它"——先判后缀，用户才不会为一个 `.rar` 收到一句谈上传上限的话。
     *
     * 超限那一道只在这条路上存在：走原生对话框那条交的是路径，与包多大无关。
     */
    const oversize = oversizeArchiveMessage(file.name, file.size);
    if (plan === undefined) {
      reset({ kind: 'refused', message: unsupportedArchiveMessage(file.name) });
    } else if (oversize !== undefined) {
      reset({ kind: 'refused', message: oversize });
    } else {
      reset({ kind: 'archive', file, plan });
    }
    // 同一份文件连挑两次要能触发第二次 change：不清值的话浏览器认为没变化。
    if (inputRef.current !== null) {
      inputRef.current.value = '';
    }
  };

  const takeFolder = async (): Promise<void> => {
    const source = await pickFolderPath(window);
    // 取消了就什么都不动：留下一个空的待装项比没反应更糟。
    if (source !== undefined && source !== '') {
      reset({ kind: 'path', source });
    }
  };

  /**
   * **有原生对话框就拿路径，没有才退回 `<input type="file">`。**
   *
   * 拿到路径之后内容一个字节都不进内存——而回退那条要把整份包读出来做 base64
   * （+37%）再走控制面，实测在那条路上撞过两处毛病（单帧不受上限约束、接收 O(n²)）。
   *
   * 完整路径可以**直接**交给 `archivePlanOf`：它内部的 `archiveBaseName` 本来就剥
   * 两种分隔符，Windows 的 `C:\…\charts.zip` 与 POSIX 的都算得出 `charts`。
   */
  const takeArchive = async (): Promise<void> => {
    const picked = await pickArchivePath(window);
    if (picked.kind === 'cancelled') {
      return;
    }
    if (picked.kind === 'unsupported') {
      inputRef.current?.click();
      return;
    }
    const plan = archivePlanOf(picked.path, props.installed);
    reset(
      plan === undefined
        ? { kind: 'refused', message: unsupportedArchiveMessage(picked.path) }
        : { kind: 'path', source: picked.path, plan },
    );
  };

  const clash =
    (pick?.kind === 'archive' && pick.plan.clash) ||
    (pick?.kind === 'path' && pick.plan?.clash === true);
  const blocked = pick === undefined || pick.kind === 'refused' || busy || (clash && !overwrite);

  const install = async (): Promise<void> => {
    /*
     * **按钮 `disabled` 之外再挡一道。**
     *
     * `disabled` 是给鼠标看的；这一句是给"点了必然失败"这件事本身看的——撞名且没勾
     * 覆盖时发出去的必然是一次被宿主拒掉的安装，而用户会以为是自己哪里没弄对。
     * `blocked` 顺带把 `pick` 收窄到装得出去的那两种。
     */
    if (blocked) {
      return;
    }
    setBusy(true);
    setOutcome(undefined);
    try {
      setOutcome({
        kind: 'done',
        installed: await props.onInstall(await requestOf(pick, overwrite)),
      });
    } catch (error) {
      setOutcome({ kind: 'failed', message: messageOf(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppModal
      open={props.open}
      footer={null}
      closable={false}
      width={480}
      centered
      destroyOnHidden
      onCancel={props.onClose}
    >
      <div data-skill-installer="true" className={styles.box}>
        <header className={styles.head}>
          <strong>安装技能</strong>
          <span className={styles.hint}>
            上传 {ARCHIVE_SUFFIXES.join(' / ')} 压缩包，或指定本机已有的技能目录
          </span>
        </header>
        <input
          ref={inputRef}
          type="file"
          hidden
          data-skill-archive-input="true"
          accept={ARCHIVE_SUFFIXES.join(',')}
          onChange={(event) => {
            takeFile(event.target.files);
          }}
        />
        <div className={styles.sources}>
          <Button
            htmlType="button"
            data-skill-pick-archive="true"
            icon={<UploadSimple size={15} />}
            onClick={() => {
              void takeArchive();
            }}
          >
            选择压缩包
          </Button>
          <Button
            htmlType="button"
            data-skill-pick-folder="true"
            icon={<FolderOpen size={15} />}
            onClick={() => {
              void takeFolder();
            }}
          >
            选择目录
          </Button>
        </div>
        <PickSummary pick={pick} />
        {clash ? (
          <div data-skill-overwrite="true" className={styles.overwrite}>
            <Checkbox
              checked={overwrite}
              onChange={(event) => {
                setOverwrite(event.target.checked);
              }}
            >
              覆盖已安装的同名技能（原有内容将被替换，且不可撤销）
            </Checkbox>
          </div>
        ) : null}
        <OutcomeNote outcome={outcome} />
        <div className={styles.actions}>
          <Button htmlType="button" data-skill-install-cancel="true" onClick={props.onClose}>
            关闭
          </Button>
          <Button
            type="primary"
            htmlType="button"
            data-skill-install-go="true"
            loading={busy}
            disabled={blocked}
            onClick={() => {
              void install();
            }}
          >
            安装
          </Button>
        </div>
      </div>
    </AppModal>
  );
}

/** 挑完之后摆出来的那一行：认不认、会装成什么名字、或者挑的是哪个目录。 */
function PickSummary(props: { pick: Pick | undefined }) {
  const { pick } = props;
  if (pick === undefined) {
    return null;
  }
  if (pick.kind === 'refused') {
    return (
      <Alert
        type="error"
        showIcon
        data-skill-install-refused={pick.message}
        title={pick.message}
        data-selectable
      />
    );
  }
  if (pick.kind === 'path') {
    // 里面那个绝对路径是用户接下来要去 Finder / 资源管理器里找的东西，得抄得走。
    return (
      <p className={styles.summary} data-skill-install-source={pick.source} data-selectable>
        {/* 压缩包算得出会装成什么名字，目录算不出——不打开看不知道里面有几份。 */}
        <span className={styles.label}>{pick.plan === undefined ? '来源目录' : '将安装为'}</span>
        <code className={styles.value}>{pick.plan?.skillName ?? pick.source}</code>
        {pick.plan === undefined ? null : <span className={styles.label}>{pick.source}</span>}
      </p>
    );
  }
  return (
    <p className={styles.summary} data-skill-install-preview={pick.plan.skillName}>
      <span className={styles.label}>将安装为</span>
      <code className={styles.value}>{pick.plan.skillName}</code>
      <span className={styles.label}>{pick.file.name}</span>
    </p>
  );
}

/**
 * 装完（或没装成）之后那一块。
 *
 * 成功那条**把名字逐个列出来**：一个包可能含多份技能，只说"装好了"的话用户不知道
 * 该拿哪个名字去调用它们。
 */
function OutcomeNote(props: { outcome: Outcome | undefined }) {
  const { outcome } = props;
  if (outcome === undefined) {
    return null;
  }
  if (outcome.kind === 'failed') {
    return (
      <Alert
        type="error"
        showIcon
        data-skill-install-error={outcome.message}
        title={outcome.message}
        data-selectable
      />
    );
  }
  return (
    <Alert
      type="success"
      showIcon
      data-skill-installed-names={outcome.installed.join(',')}
      title={`已安装：${outcome.installed.join('、')}`}
      data-selectable
    />
  );
}

async function requestOf(
  pick: Exclude<Pick, { kind: 'refused' }>,
  force: boolean,
): Promise<Parameters<InstallSkill>[0]> {
  if (pick.kind === 'path') {
    // 有路径就把路径交出去：内容一个字节都不进内存，与包多大无关。
    return { kind: 'path', source: pick.source, force };
  }
  const base64Bytes = await readFileBase64(pick.file);
  if (base64Bytes === undefined) {
    throw new Error(`${pick.file.name} 无法读取，该文件未上传。`);
  }
  return { kind: 'archive', fileName: pick.file.name, base64Bytes, force };
}

/** 失败的消息**原样**取出来：那句话是写给用户的，包一层通用话等于把它删掉。 */
function messageOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message === ''
    ? '安装失败，后台服务未说明原因。请确认所选内容是一个完整的技能包，然后重试。'
    : message;
}
