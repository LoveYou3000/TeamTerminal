import { Select } from "antd";

export interface TagSelectProps {
  value?: string[];
  onChange?: (next: string[]) => void;
  /** 已有的标签，作为候选。 */
  options?: string[];
  disabled?: boolean;
  placeholder?: string;
}

/** 标签输入框：输入后回车新建，也可以从已有标签中选择。 */
export function TagSelect({
  value,
  onChange,
  options = [],
  disabled,
  placeholder = "输入标签后回车，可选择已有标签",
}: TagSelectProps) {
  return (
    <Select
      disabled={disabled}
      maxCount={20}
      mode="tags"
      onChange={onChange}
      options={options.map((name) => ({ value: name, label: name }))}
      placeholder={placeholder}
      style={{ width: "100%" }}
      tokenSeparators={[",", "，", ";", "；"]}
      value={value}
    />
  );
}
