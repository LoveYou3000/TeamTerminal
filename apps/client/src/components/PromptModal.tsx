/** 带一个输入框的小弹窗：新建文件夹、重命名这类只要一个名字的操作用。 */

import { validateRemoteName } from "@tt/shared";
import { Form, Input, Modal } from "antd";
import { useEffect, useState } from "react";
import { describeError } from "../sftp";

export interface PromptModalProps {
  open: boolean;
  title: string;
  /** 输入框的标签。 */
  label: string;
  initialValue: string;
  okText: string;
  onCancel: () => void;
  /** 用户确认时调用；抛出的错误显示在输入框下面，弹窗不关。 */
  onSubmit: (value: string) => Promise<void>;
}

export function PromptModal({
  open,
  title,
  label,
  initialValue,
  okText,
  onCancel,
  onSubmit,
}: PromptModalProps) {
  const [form] = Form.useForm<{ value: string }>();
  const [saving, setSaving] = useState(false);

  // 每次打开都回到初始值、清掉上次的错误。
  useEffect(() => {
    if (open) {
      form.setFieldsValue({ value: initialValue });
      form.setFields([{ name: "value", errors: [] }]);
    }
  }, [open, initialValue, form]);

  async function handleSubmit(): Promise<void> {
    const value = String(form.getFieldValue("value") ?? "").trim();
    const invalid = validateRemoteName(value);
    if (invalid) {
      form.setFields([{ name: "value", errors: [invalid] }]);
      return;
    }
    setSaving(true);
    try {
      await onSubmit(value);
      onCancel();
    } catch (error) {
      form.setFields([{ name: "value", errors: [describeError(error)] }]);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      cancelText="取消"
      confirmLoading={saving}
      okText={okText}
      onCancel={onCancel}
      onOk={() => void handleSubmit()}
      open={open}
      title={title}
      width={420}
    >
      <Form form={form} layout="vertical" onFinish={() => void handleSubmit()}>
        <Form.Item
          label={label}
          name="value"
          rules={[
            {
              validator: (_, value: string | undefined) => {
                const invalid = validateRemoteName((value ?? "").trim());
                return invalid ? Promise.reject(new Error(invalid)) : Promise.resolve();
              },
            },
          ]}
        >
          <Input autoFocus onPressEnter={() => void handleSubmit()} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
