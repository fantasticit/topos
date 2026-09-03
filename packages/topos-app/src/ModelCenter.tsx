import { useState } from 'react';
import { Alert, Button, Form, Input, Modal, Select, Tag, Tooltip } from 'antd';
import { Pencil, Plus, X } from 'lucide-react';

import type { ListedModel } from './live-state.js';
import { messageOf } from './mcp-view-helpers.js';
import {
  DEFAULT_PROVIDER_ID,
  MODEL_CONFIG_KEY,
  baseUrlProblemOf,
  profileDraftOf,
  providerGroups,
  providerOf,
} from './model-providers.js';
import styles from './model-center.module.css';
import { EmptyState } from './EmptyState.js';

export function ModelCenter(props: {
  models: readonly ListedModel[];
  /** 这一刻在用的那个档案。**不给即不标**——猜一个"当前"比不标更糟。 */
  currentModelId?: string | null | undefined;
  /**
   * 保存这份草稿。**失败要 reject**——组合根把它吞成一次静默的 no-op 时，
   * 用户看到的就是"点了保存，什么都没发生"。
   */
  onSaveModel?: (draft: Record<string, unknown>) => void | Promise<void>;
  /*
   * **这里从前还有四个 prop：`visionId` / `onPickVision` / `imageGenId` /
   * `onPickImageGen`。它们没了。**
   *
   * 那四个把「哪一块能力用哪个模型」画成了**模型档案的属性**（每张卡两枚图标、
   * 两个徽章），而它其实是某一块能力的选择。后果有两层：这一页要认识每一块用模型的
   * 能力（再来一块就再加两个 prop），而用户要在两个页面之间来回——能力的开关在
   * 「插件」页，能力用哪个模型在这里。
   *
   * 现在那条指派住在「插件」页上那一块自己的卡片里（`CapabilityPane`）。
   */
}) {
  /**
   * 编辑器当前在改哪一条。`null` 即新增，`undefined` 即没开。
   *
   * 配好之后改不动是实测撞上的：端点填错一个字符、密钥过期、想换模型名——
   * 一条路都没有，用户只能去手改 `config.json`。
   */
  const [editing, setEditing] = useState<ListedModel | null | undefined>(undefined);
  /**
   * 上一次保存失败说了什么。**空串即没有失败。**
   *
   * 没有它的时候，保存失败与保存成功在屏幕上长得一模一样：编辑器关掉、列表不变。
   * 全局那条错误确实记下了，但它唯一的呈现位置是输入框上方那条提示，而这张弹窗的
   * 遮罩正好盖住那里——用户看到的就是"点了没反应"。
   */
  const [saveError, setSaveError] = useState('');
  /**
   * 这一次保存还在路上。**改成 await 之后才有的这段窗口**：以前点了就 fire-and-forget，
   * 现在连点两下就是两次 `model.upsert`，第二次带的还是同一份草稿。
   */
  const [saving, setSaving] = useState(false);
  return (
    <div data-model-center="true" className={styles.center}>
      <section className={styles.section}>
        <h3 className={styles.heading}>自定义模型</h3>
        <div className={styles.config}>
          <div>
            <div className={styles.configTitle}>本地配置文件</div>
            <p className={styles.configHint}>
              管理写入
              <code data-model-config-key={MODEL_CONFIG_KEY}>{MODEL_CONFIG_KEY}</code>
              的模型档案，与命令行共用同一份。
            </p>
          </div>
          <Button
            data-model-add="true"
            icon={<Plus size={14} />}
            onClick={() => {
              setEditing(null);
            }}
          >
            添加模型
          </Button>
        </div>
      </section>
      <section className={styles.section}>
        <h3 className={styles.heading}>已保存模型</h3>
        {props.models.length === 0 ? (
          <div data-model-empty="true">
            <EmptyState
              compact
              title="还没有配置自定义模型"
              description="添加后会写入本地配置，并出现在聊天模型下拉列表中。"
            />
          </div>
        ) : (
          <div className={styles.list}>
            {props.models.map((profile) => (
              <article
                key={profile.id}
                data-model-profile={profile.id}
                data-model-key-set={String(profile.apiKeySet)}
                data-model-current={String(props.currentModelId === profile.id)}
                className={styles.item}
              >
                <div className={styles.itemMain}>
                  <div className={styles.itemName}>
                    {profile.displayName}
                    {props.currentModelId === profile.id ? (
                      <span className={styles.badge} data-model-in-use="true" data-tone="green">
                        使用中
                      </span>
                    ) : null}
                  </div>
                  <div className={styles.itemMeta}>
                    <span className={styles.model}>{profile.model}</span>
                    {/*
                     * **没配密钥是中性事实，不是警示。** 本地模型服务（Ollama、
                     * LM Studio 这类）本来就不校验凭据，档案没有密钥照样能用；
                     * 用琥珀去标它，等于每次打开设置都提醒用户去补一个端点根本
                     * 不看的东西。
                     */}
                    <span className={styles.key} data-tone={profile.apiKeySet ? 'green' : 'slate'}>
                      {profile.apiKeySet ? '已配密钥' : '未配密钥'}
                    </span>
                  </div>
                </div>
                {/*
                 * 操作收成一排图标：它们是**次要动作**。此前两个按钮各占一整行、居中，
                 * 一张卡看起来像两个主操作，而卡片真正要说的是"这个档案是什么"。
                 */}
                <div className={styles.itemActions}>
                  <Tooltip title="修改">
                    <Button
                      type="text"
                      size="small"
                      className={styles.iconAction ?? ''}
                      data-model-edit={profile.id}
                      aria-label="修改"
                      icon={<Pencil size={15} />}
                      onClick={() => {
                        setEditing(profile);
                      }}
                    />
                  </Tooltip>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      <ModelEditor
        /*
         * **`key` 绑在被编辑的那一条上。**
         *
         * 编辑器的初值走 `useState(initial?.model ?? '')`，那只在首次挂载时生效；
         * 而这个组件一直挂着（`open` 只切换 Modal 的可见性）。不换 key 的话，
         * 点「修改」打开的是一张空白表——初值等于没写。
         */
        key={editing === null || editing === undefined ? 'new' : editing.id}
        open={editing !== undefined}
        {...(editing === null || editing === undefined ? {} : { editing })}
        error={saveError}
        onClose={() => {
          setSaveError('');
          setEditing(undefined);
        }}
        /*
         * **保存成了才关。** 失败还关掉的话，用户刚填的那一整张表连同失败一起消失，
         * 而他并不知道自己白填了——那正是「点了没反应」的另一半。
         */
        saving={saving}
        onSave={(draft) => {
          if (saving) {
            return;
          }
          setSaving(true);
          void (async () => {
            try {
              await props.onSaveModel?.(draft);
              setSaveError('');
              setEditing(undefined);
            } catch (error) {
              setSaveError(messageOf(error));
            } finally {
              setSaving(false);
            }
          })();
        }}
      />
    </div>
  );
}

/**
 * 一份既有档案对应哪个提供方。按端点反查——档案里没记提供方，而端点是它唯一的凭据。
 * 认不出来就是"自定义"，那也确实是它的处境。
 */
function providerIdOf(profile: ListedModel | undefined): string {
  if (profile === undefined) {
    return DEFAULT_PROVIDER_ID;
  }
  const matched = [...providerGroups()]
    .flatMap((group) => ('options' in group ? group.options : [group]))
    .find((option) => providerOf(String(option.value)).baseUrl === profile.baseUrl);
  return matched === undefined ? 'custom' : String(matched.value);
}

/**
 * 界面**不编辑、但必须原样带回去**的那几项。
 *
 * `ModelProfile` 上有 `fillUsage` / `usageScope`，而这张表单不管它们。
 * `upsertModelProfile` 是整条替换——不带回去，一次"改个密钥"就把用户手配的东西
 * 全清了，而屏幕上没有任何区别。
 *
 * **`contextWindow` 与 `rpmLimit` 都不在这份名单里**：它们现在是表单里真正的两格，
 * 由 `positiveIntDraft` 出值。留在这里的话，用户清空那一格之后旧值会被原样带回去，
 * 于是"取消配置"这件事永远做不到。
 *
 * `fresh` 恒发 `fillUsage: []`，所以这里要**排在它后面**覆盖掉。
 */
function carriedOver(initial: ListedModel): Record<string, unknown> {
  return {
    ...(initial.fillUsage === undefined ? {} : { fillUsage: initial.fillUsage }),
    ...(initial.usageScope === undefined ? {} : { usageScope: initial.usageScope }),
  };
}

/**
 * 输入框里那串字符该变成档案里的什么。
 *
 * 三种结局分得很开：**空 = 没配过**（字段整个不发，那正是今天所有档案的形态，
 * 也是运行时「整块不装」的入口）；**正整数 = 配了**；**其余 = 拦住**。
 *
 * 拦在这里而不是等控制面拒：那边确实会回 `INVALID_PARAMS`，但用户拿到的是一条
 * 与他刚做的事毫无联系的报错，而这一格自己就判得出来。发一个 `0` 出去更糟——
 * core 对非正整数的上限是**装配期抛**，那会把此后每一次运行都带走。
 *
 * 上下文窗口与 RPM 额度**共用这一份判定**：两格的三种结局逐条同义，各写一份的话
 * 迟早分叉，而分叉的那一天没有任何地方会说——只是其中一格开始收下 `0`。
 * 差别只有量纲那一个词，所以它是参数。
 */
function positiveIntDraft(
  raw: string,
  unit: string,
): {
  readonly value?: number | undefined;
  readonly problem?: string | undefined;
} {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return {};
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return { problem: `请输入正整数${unit}；留空表示不配置。` };
  }
  return { value: parsed };
}

/** 显示名跟着模型名走；模型名没改就保留原来那个（用户可能手改过它）。 */
function displayNameOf(
  fresh: { model: string; displayName: string },
  initial: ListedModel,
): string {
  return fresh.model === initial.model ? initial.displayName : fresh.displayName;
}

function ModelEditor(props: {
  open: boolean;
  /** 在改哪一条。不给即新增。 */
  editing?: ListedModel | undefined;
  /** 上一次保存失败说了什么。空串即没失败过。 */
  error?: string | undefined;
  /** 这一次保存还在路上——按钮据此禁用，防连点发出两次 upsert。 */
  saving?: boolean | undefined;
  onClose: () => void;
  onSave: (draft: Record<string, unknown>) => void;
}) {
  const initial = props.editing;
  const [providerId, setProviderId] = useState(providerIdOf(initial));
  const [model, setModel] = useState(initial?.model ?? '');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(
    initial?.baseUrl ?? providerOf(DEFAULT_PROVIDER_ID).baseUrl,
  );
  const [contextWindow, setContextWindow] = useState(
    initial?.contextWindow === undefined ? '' : String(initial.contextWindow),
  );
  const [rpmLimit, setRpmLimit] = useState(
    initial?.rpmLimit === undefined ? '' : String(initial.rpmLimit),
  );
  const provider = providerOf(providerId);
  const fresh = profileDraftOf({ providerId, model, apiKey, baseUrl });
  // 判的是**最终会存下去的那个地址**（预设提供商用它自己的），不是输入框里的字符串。
  const urlProblem = baseUrlProblemOf(fresh.baseUrl);
  const windowDraft = positiveIntDraft(contextWindow, ' token 数');
  const rpmDraft = positiveIntDraft(rpmLimit, '（每分钟请求数）');
  /*
   * **改的时候 id 不动。**
   *
   * `profileDraftOf` 按 provider + 模型名现推 id，而密钥是按 id 存的：让 id 随模型名
   * 变，一次"改个模型名"就变成新增一条 + 旧的成孤儿 + 密钥留在旧 id 上。
   *
   * **密钥留空即不动它**：`apiKey` 给 `undefined` 在 core 那层的语义正是"这次不改
   * 密钥"（`upsertModelProfile` 的注释：清空会让一次改显示名的操作顺手把端点打死）。
   * 所以留空时整个字段不发出去，而不是发一个空串。
   */
  const draft: Record<string, unknown> =
    initial === undefined
      ? fresh
      : {
          ...fresh,
          id: initial.id,
          displayName: displayNameOf(fresh, initial),
          // **界面不认识的字段原样带回去**：`upsertModelProfile` 是整条替换，
          // 漏掉它们就等于一次"改个密钥"把用户手配的补零字段清空。
          ...carriedOver(initial),
        };
  if (initial !== undefined && apiKey.trim() === '') {
    delete draft.apiKey;
  }
  // 空 = 没配过，字段整个不发。发一个 `0` 或 `NaN` 出去，运行时那一整块要么装不上，
  // 要么在装配期抛——两种都是"看着配好了、实则更糟"。
  if (windowDraft.value !== undefined) {
    draft.contextWindow = windowDraft.value;
  }
  if (rpmDraft.value !== undefined) {
    draft.rpmLimit = rpmDraft.value;
  }
  return (
    <Modal open={props.open} footer={null} closable={false} width={520} centered destroyOnHidden>
      <div data-model-editor="true" className={styles.editorBody}>
        <header className={styles.editorHead}>
          <div className={styles.editorTitle}>
            <strong>添加模型</strong>
            <Tag>仅支持 OpenAI 兼容协议 API</Tag>
          </div>
          <Button type="text" aria-label="关闭" icon={<X size={16} />} onClick={props.onClose} />
        </header>
        {/*
         * **失败摆在表单上方、留在这张弹窗里。** 全局那条提示在输入框上方，而这张
         * 弹窗的遮罩正好盖住它——写进去等于没说。
         */}
        {props.error === undefined || props.error === '' ? null : (
          <Alert type="error" showIcon data-model-save-error="true" title={props.error} />
        )}
        <Form layout="vertical" className={styles.form}>
          <Form.Item
            label={
              <span className={styles.providerLabel}>
                提供商
                {provider.docsUrl === undefined ? null : (
                  <a href={provider.docsUrl} target="_blank" rel="noreferrer">
                    查看文档
                  </a>
                )}
              </span>
            }
          >
            <Select
              data-model-provider="true"
              showSearch
              optionFilterProp="label"
              options={[...providerGroups()]}
              value={providerId}
              onChange={(next) => {
                setProviderId(next);
                setBaseUrl(providerOf(next).baseUrl);
              }}
            />
          </Form.Item>
          {provider.id === 'custom' ? (
            /*
             * **地址不对当场说出来**，不要等到第一次发请求。此前只判空串，于是
             * `api.example` 这类非空但解析不了的写法一路存进配置，直到发请求时
             * 才炸成一条光秃秃的 `Invalid URL`——不说是哪个字段、哪个档案。
             */
            <Form.Item
              label="端点"
              {...(urlProblem === undefined
                ? {}
                : { validateStatus: 'error' as const, help: urlProblem })}
            >
              <Input
                data-model-base-url="true"
                value={baseUrl}
                placeholder="http://127.0.0.1:11434/v1"
                onChange={(event) => {
                  setBaseUrl(event.target.value);
                }}
              />
            </Form.Item>
          ) : (
            <input type="hidden" data-model-base-url="true" value={baseUrl} readOnly />
          )}
          {/*
           * **密钥可以为空**：本地模型服务不校验凭据，运行时也不再把它当必填。
           * 说明分两种情形——新增时留空即"这个端点不需要凭据"，修改时留空则是
           * "这次不动已保存的密钥"（`draft` 里那段注释说的就是它）。两句话必须
           * 分开，混成一句会让人以为改档案时留空会把密钥清掉。
           */}
          <Form.Item
            label="API Key"
            extra={
              initial === undefined
                ? '连接本地模型服务（例如 Ollama、LM Studio）时可留空；云服务的端点需要填写。'
                : '留空表示不修改已保存的密钥。'
            }
          >
            <Input.Password
              data-model-key="true"
              value={apiKey}
              placeholder="本地模型服务可留空"
              onChange={(event) => {
                setApiKey(event.target.value);
              }}
            />
          </Form.Item>
          <Form.Item label="模型名称">
            <Input
              data-model-name="true"
              value={model}
              onChange={(event) => {
                setModel(event.target.value);
              }}
            />
          </Form.Item>
          {/*
           * **上下文窗口只能用户填。**
           *
           * 兼容端点既不在请求前告知窗口大小，也不随响应回传；运行时也刻意不内置
           * 「模型名 → 上限」表——那种表换模型时会静默过期，而一个过期的上限比
           * 没有上限更危险（照着它压缩，压掉的是真内容）。
           *
           * 说明文字要说清**填了会发生什么**：只有提醒，历史一个字不动。
           * 压缩会改写模型看到的对话，那不能靠一格输入框顺手打开。
           */}
          <Form.Item
            label="上下文窗口（token）"
            extra="请参考文档手动设置。配置后将在接近上限时提示收尾，避免会话中断；留空则不限制。默认仅预警，不修改对话历史"
            {...(windowDraft.problem === undefined
              ? {}
              : { validateStatus: 'error' as const, help: windowDraft.problem })}
          >
            <Input
              data-model-context-window="true"
              value={contextWindow}
              placeholder="留空表示不限制，例如 128000"
              onChange={(event) => {
                setContextWindow(event.target.value);
              }}
            />
          </Form.Item>
          {/*
           * **每分钟请求数同样只能用户填。**
           *
           * 端点不在响应里回传自己的额度，而额度还随套餐变；猜一张表出来，换个套餐
           * 那天它会静默过期。填了之后，模型请求发出前先排队——**排队不是退避**：
           * 撞了再退的话，并发的子代理各退各的，谁也不知道另外几个也在占同一份额度，
           * 于是一起退、一起冲、再一起撞（那正是 `used: 31` 的形状）。
           */}
          <Form.Item
            label="每分钟请求数上限"
            extra="请填入每分钟请求上限。设置后请求将排队发出，由团队成员共享额度；留空则不限流，触发上限时将自动重试"
            {...(rpmDraft.problem === undefined
              ? {}
              : { validateStatus: 'error' as const, help: rpmDraft.problem })}
          >
            <Input
              data-model-rpm-limit="true"
              value={rpmLimit}
              placeholder="留空表示不限流，例如 15"
              onChange={(event) => {
                setRpmLimit(event.target.value);
              }}
            />
          </Form.Item>
          <input type="hidden" data-model-id="true" value={String(draft.id)} readOnly />
          <div className={styles.actions}>
            <Button data-model-editor-cancel="true" onClick={props.onClose}>
              取消
            </Button>
            <Button
              type="primary"
              data-model-save="true"
              disabled={
                props.saving === true ||
                model.trim() === '' ||
                urlProblem !== undefined ||
                windowDraft.problem !== undefined ||
                rpmDraft.problem !== undefined
              }
              onClick={() => {
                props.onSave({ ...draft });
              }}
            >
              保存
            </Button>
          </div>
        </Form>
      </div>
    </Modal>
  );
}
