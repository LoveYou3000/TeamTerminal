import {
  CREDENTIAL_FILTER_LABELS,
  type CredentialStatusFilter,
  EMPTY_FILTER,
  type Tag,
  type TagsMode,
  type TerminalFilter,
} from "@tt/shared";
import { Input, Segmented, Select, Space } from "antd";

export interface TerminalFilterBarProps {
  /** 当前可选的标签（一般是列表里出现过的标签）。 */
  tags: Tag[];
  value: TerminalFilter;
  onChange: (next: TerminalFilter) => void;
}

/** 凭据状态筛选：不选就是全部。 */
const CREDENTIAL_OPTIONS: { value: CredentialStatusFilter; label: string }[] = [
  { value: "due", label: CREDENTIAL_FILTER_LABELS.due },
  { value: "expired", label: CREDENTIAL_FILTER_LABELS.expired },
  { value: "expiring", label: CREDENTIAL_FILTER_LABELS.expiring },
];

/** 标签多选 + 任一/全部切换 + 凭据状态 + 关键字搜索。 */
export function TerminalFilterBar({ tags, value, onChange }: TerminalFilterBarProps) {
  const patch = (partial: Partial<TerminalFilter>) =>
    onChange({ ...EMPTY_FILTER, ...value, ...partial });

  return (
    <Space wrap size="middle">
      <Select
        allowClear
        maxTagCount="responsive"
        mode="multiple"
        // 选项的 value 是标签 id，输入时要按标签名匹配
        optionFilterProp="label"
        onChange={(tagIds: string[]) => patch({ tagIds })}
        options={tags.map((tag) => ({ value: tag.id, label: tag.name }))}
        placeholder="按标签筛选（可多选）"
        popupMatchSelectWidth={false}
        style={{ minWidth: 280 }}
        value={value.tagIds}
      />
      <Segmented
        disabled={value.tagIds.length === 0}
        onChange={(mode) => patch({ tagsMode: mode as TagsMode })}
        options={[
          { label: "满足任一", value: "any" },
          { label: "满足全部", value: "all" },
        ]}
        value={value.tagsMode}
      />
      <Select
        allowClear
        onChange={(credential: CredentialStatusFilter | undefined) =>
          patch({ credential: credential ?? "all" })
        }
        options={CREDENTIAL_OPTIONS}
        placeholder="凭据状态"
        popupMatchSelectWidth={false}
        style={{ width: 132 }}
        value={value.credential === "all" ? undefined : value.credential}
      />
      <Input.Search
        allowClear
        onChange={(event) => patch({ keyword: event.target.value })}
        placeholder="搜索名称、地址、用户名或标签"
        style={{ width: 300 }}
        value={value.keyword}
      />
    </Space>
  );
}
