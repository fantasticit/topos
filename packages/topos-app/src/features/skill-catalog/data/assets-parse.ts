import { type ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import { asRows, asStrings } from '@/shared/lib/parse-rows.js';
import { asSkillAvatar } from '../model/skill-avatar.js';

/**
 * 资产清单：`{ name, description? }`。
 *
 * **纯字符串数组也认**——那是老版本 sidecar 的形态。桌面端与宿主是两个进程、各自
 * 升级，不认它的后果是技能栏整个空掉：用户以为技能都没了，而它们全在，模型也还在用。
 */
/**
 * 一个可选的文本字段：**是非空字符串才带上，否则整个缺席**。
 *
 * 不给空串是有讲究的：下游按"有没有这一栏"决定写不写它（`personLabelOf`），
 * 一个空串会让「人名 · 职业」变成一个孤零零的间隔号。
 */
function textField(key: string, value: unknown): Record<string, string> {
  return typeof value === 'string' && value.trim() !== '' ? { [key]: value } : {};
}

export function asAssets(value: unknown): ListedAsset[] {
  return asRows(value).flatMap((row) => {
    if (typeof row === 'string') {
      return row === '' ? [] : [{ name: row }];
    }
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const item = row as {
      name?: unknown;
      description?: unknown;
      displayName?: unknown;
      profession?: unknown;
      origin?: unknown;
      removable?: unknown;
      preset?: unknown;
      avatar?: unknown;
    };
    if (typeof item.name !== 'string') {
      return [];
    }
    return [
      {
        name: item.name,
        ...(item.preset === true ? { preset: true as const } : {}),
        // 抠不出描述不等于不存在：缺了它照常列出这一条，只是少一行字。
        ...(typeof item.description === 'string' && item.description !== ''
          ? { description: item.description }
          : {}),
        /*
         * **展示面那两栏一路带下去。** 后台早就在报（`expert.list` 走
         * `expertDisplayOf`），而这里此前只挑了名字与描述——于是清单上是一排
         * `engineer`、`product-director` 这样的文件名，那两栏一个字都没上屏，
         * 且没有任何一处会报错。技能也可以携带展示名与独立头像。
         */
        ...textField('displayName', item.displayName),
        ...(asSkillAvatar(item.avatar) === undefined ? {} : { avatar: asSkillAvatar(item.avatar) }),
        ...textField('profession', item.profession),
        ...(item.removable === true && (item.origin === 'user' || item.origin === 'workspace')
          ? { removable: true as const, origin: item.origin }
          : {}),
      },
    ];
  });
}

export function asTeamNames(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  return asStrings((value as { names?: unknown }).names);
}

/**
 * 包自带的那几个团队。**与 `names` 分开**：合成一份就分不出"这个团队在不在我的
 * 工作区里"，而选择器要把这件事显示出来（改它要去哪儿改，取决于它住在哪儿）。
 */
export function asBuiltinTeamNames(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  return asStrings((value as { builtin?: unknown }).builtin);
}

/**
 * 每个团队叫什么、一句话是什么（后台的 `displays`）。
 *
 * 回的是一张**按名字查**的表：两份名单（工作区自己的 / 包自带的）是分开报的，
 * 而展示面对两份都适用——按名字查一次，比把它拆成两份跟着走要少一处会漂移的地方。
 *
 * **查不到就是没有**：团章坏掉的那一个照样在名单里，只是没有名字可写（`personLabelOf`
 * 会退到标识）。
 */
export function asTeamDisplays(value: unknown): Map<string, ListedAsset> {
  if (typeof value !== 'object' || value === null) {
    return new Map();
  }
  const rows = asAssets((value as { displays?: unknown }).displays);
  return new Map(rows.map((row) => [row.name, row]));
}
