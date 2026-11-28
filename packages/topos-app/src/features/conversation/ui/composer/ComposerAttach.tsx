import { HiddenFileInput } from '@topos/ui/v6.js';
import type { TrackedUpload } from './use-attachment-uploads.js';
import { Button } from '@topos/ui/controls.js';
import { Paperclip } from '@topos/ui/icons.js';
import { useRef, useState } from 'react';

import {
  uploadAsMention,
  uploadPathAsMention,
} from '@/features/conversation/application/composer/attachment-upload.js';
import {
  settleAttach,
  type AttachOutcome,
  type UploadFile,
  type UploadFilePath,
} from '@/features/conversation/model/composer/attachments.js';
import menuStyles from '@/shared/ui/composer-menu.module.css';
import { pickUploadPaths } from '@/platform/desktop/pick-upload.js';
import type { Mention } from '@/shared/lib/mention.js';

/**
 * 上传附件那个按钮。
 *
 * ## 两条路，有原生对话框就别读内容
 *
 * 桌面端点下去弹的是**系统文件对话框**，用户挑完给的是一条盘上的路径——宿主自己去
 * 读，内容一个字节都不进这个进程。此前这条按钮一律走下面那个藏起来的 `input`：
 * webview 里的 `File` 说不出自己在盘上的位置，于是一份 200 MB 的附件只能读成
 * base64 塞进单帧 JSON-RPC，主线程同步序列化几百 MB 字符串——界面全无反应，
 * 随后 webview 被系统按内存杀掉。扩展能力安装那条路早就改成走路径了，这条一直没跟上。
 *
 * 真正的文件选择器**仍然留着**：浏览器里跑的开发服、单独部署的网页、旧外壳配新
 * 页面，都只有它。原生控件长得各家不同、也没法跟输入框那一排圆钮对齐，所以是
 * 藏起来的 `input` + 点按钮转发。
 *
 * ## 三档降级，每一档都得是**明确**的动作
 *
 * 挑中了就传；**取消什么都不做**（退回去再弹一个网页版文件框会让人莫名其妙）；
 * 没有原生对话框才落回 `input`。
 *
 * **逐个上传、逐个插 chip**：一次选五份时，先传完的先出现比"全部转圈然后一起蹦出来"
 * 更像话；某一份失败也不该把其余四份一起拖掉。
 */
export function ComposerAttach(props: {
  menu?: boolean;
  upload: UploadFile<File>;
  /**
   * 走路径那条。**必传，但可以是 `undefined`**——「宿主给不出这条能力」是一种要
   * 明确说出口的状态，写成可选属性的话，接线时漏掉这一格与故意不给长得一模一样。
   */
  uploadPath: UploadFilePath | undefined;
  uploading?: boolean | undefined;
  onAttached: (mention: Mention) => void;
  onUploadStatus?: ((name: string, total?: number) => TrackedUpload) | undefined;
  /** 上传失败时宿主给的原因。调用方负责摆出来。 */
  onRefused?: ((message: string) => void) | undefined;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  /** 逐个跑、逐个落。**一份的结局不影响下一份**。 */
  const runAll = async (jobs: readonly (() => Promise<AttachOutcome>)[]): Promise<void> => {
    setBusy(true);
    try {
      for (const job of jobs) {
        settleAttach(await job(), props.onAttached, (message) => {
          props.onRefused?.(message);
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const take = async (files: FileList | null): Promise<void> => {
    if (files === null || files.length === 0) {
      return;
    }
    /*
     * **这条路上 `nativePicker` 恒为假，不去探测。**
     *
     * 走到这里只有两种可能：这个环境没有原生对话框，或者有 Tauri 但那条命令不在
     * （旧外壳配新页面）。两种情形下"请改用回形针按钮"都是一条死路——用户刚按的
     * 就是它。探测 `window` 只答得出"有没有 Tauri"，而这里要问的是"另一条路走不走
     * 得通"，那件事这一次尝试已经回答过了。
     */
    await runAll(
      [...files].map((file) => async () => {
        const tracked = props.onUploadStatus?.(file.name, file.size);
        try {
          return await uploadAsMention(file, props.upload, tracked?.feedback);
        } finally {
          tracked?.finish();
        }
      }),
    );
    // 同一份文件连传两次要能触发第二次 change：不清值的话浏览器认为没变化。
    if (inputRef.current !== null) {
      inputRef.current.value = '';
    }
  };

  const open = async (): Promise<void> => {
    const uploadPath = props.uploadPath;
    if (uploadPath === undefined) {
      inputRef.current?.click();
      return;
    }
    const picked = await pickUploadPaths(window);
    if (picked.kind === 'cancelled') {
      return;
    }
    if (picked.kind === 'unsupported') {
      inputRef.current?.click();
      return;
    }
    await runAll(
      picked.paths.map((source) => async () => {
        const tracked = props.onUploadStatus?.(
          source.replaceAll('\\', '/').split('/').pop() ?? source,
        );
        try {
          return await uploadPathAsMention(source, uploadPath);
        } finally {
          tracked?.finish();
        }
      }),
    );
  };

  return (
    <>
      <HiddenFileInput
        ref={inputRef}

        multiple
        data-composer-attach-input=""
        onChange={(event) => {
          void take(event.target.files);
        }}
      />
      <Button
        type="text"
        htmlType="button"
        shape={props.menu ? 'default' : 'circle'}
        disabled={busy}
        className={(props.menu ? menuStyles.row : '') ?? ''}
        data-composer-attach=""
        aria-busy={busy || props.uploading === true}
        aria-label="上传附件"
        icon={props.menu ? undefined : <Paperclip size={16} />}
        onClick={() => {
          void open();
        }}
      >
        {props.menu ? <Paperclip size={16} /> : null}
        {props.menu ? <span className={menuStyles.name}>上传附件</span> : null}
      </Button>
    </>
  );
}
