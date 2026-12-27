/**
 * 新建 / 编辑终端的表单弹窗。
 * 提交前用 terminalInputSchema 校验，失败时把第一条问题作为表单级错误展示。
 */

import type { Terminal, TerminalInput } from "@tt/shared";
import {
  collectZodIssues,
  credentialExpiresAt,
  ROTATION_PERIOD_MAX_DAYS,
  ROTATION_PERIOD_MIN_DAYS,
  ROTATION_PERIOD_PRESETS,
  ROTATION_REMINDER_DAYS,
  terminalInputSchema,
} from "@tt/shared";
import { TagSelect } from "@tt/ui";
import { Alert, App, Button, Form, Input, InputNumber, Modal, Radio, Space } from "antd";
import { useEffect, useState } from "react";
import { getApi } from "../api/session";
import { formatDate } from "../lib/format";

export interface TerminalFormModalProps {
  open: boolean;
  /** 新建时必填（终端归属团队）；编辑时忽略。 */
  teamId: string | null;
  /** 传入则为编辑模式。 */
  terminal: Terminal | null;
  /** 当前团队已有标签名，作为标签输入的候选。 */
  tagOptions: string[];
  onCancel: () => void;
  onSaved: (terminal: Terminal) => void;
}

interface FormValues {
  name: string;
  address: string;
  port: number | null;
  username: string;
  authKind: "password" | "private_key";
  secret?: string;
  passphrase?: string;
  /** 天；空表示不提醒。 */
  rotationPeriodDays?: number | null;
  tagNames?: string[];
  notes?: string;
}

/** 凭据有效期：数字框加快捷天数，满足 Form.Item 的 value / onChange 约定。 */
function RotationPeriodInput({
  value,
  onChange,
}: {
  value?: number | null;
  onChange?: (next: number | null) => void;
}) {
  return (
    <Space wrap size={[4, 4]}>
      <InputNumber
        addonAfter="天"
        max={ROTATION_PERIOD_MAX_DAYS}
        min={ROTATION_PERIOD_MIN_DAYS}
        onChange={(next) => onChange?.(next ?? null)}
        placeholder="不提醒"
        precision={0}
        style={{ width: 110 }}
        value={value}
      />
      {ROTATION_PERIOD_PRESETS.map((days) => (
        <Button key={days} size="small" type="link" onClick={() => onChange?.(days)}>
          {days} 天
        </Button>
      ))}
    </Space>
  );
}

export function TerminalFormModal({
  open,
  teamId,
  terminal,
  tagOptions,
  onCancel,
  onSaved,
}: TerminalFormModalProps) {
  const { message } = App.useApp();
  const [form] = Form.useForm<FormValues>();
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const authKind = Form.useWatch("authKind", form);
  const secretValue = Form.useWatch("secret", form);
  const periodDays = Form.useWatch("rotationPeriodDays", form);

  const editing = terminal !== null;

  // 编辑时填了新的密码或私钥，保存就会记一次轮换：提前告诉用户到期时间会怎么变。
  const secretTyped = typeof secretValue === "string" && secretValue.length > 0;
  const nextExpiry =
    typeof periodDays === "number"
      ? credentialExpiresAt(new Date().toISOString(), periodDays)
      : null;
  const rotationHint =
    editing && secretTyped
      ? nextExpiry
        ? `保存后会记录一次轮换，到期时间重新算：${formatDate(nextExpiry)}`
        : "保存后会记录一次轮换。"
      : null;

  useEffect(() => {
    if (!open) {
      return;
    }
    setFormError(null);
    if (terminal) {
      form.setFieldsValue({
        name: terminal.name,
        address: terminal.address,
        port: terminal.port,
        username: terminal.username,
        authKind: terminal.authKind,
        secret: "",
        passphrase: "",
        rotationPeriodDays: terminal.rotationPeriodDays,
        tagNames: terminal.tags.map((tag) => tag.name),
        notes: terminal.notes,
      });
    } else {
      form.setFieldsValue({
        name: "",
        address: "",
        port: 22,
        username: "",
        authKind: "password",
        secret: "",
        passphrase: "",
        rotationPeriodDays: undefined,
        tagNames: [],
        notes: "",
      });
    }
  }, [open, terminal, form]);

  async function handleSubmit(): Promise<void> {
    if (saving) {
      return;
    }
    const values = await form.validateFields().catch(() => null);
    if (!values) {
      return;
    }
    setFormError(null);

    // 密码或私钥：新建必填；编辑留空表示保持不变。
    const secret = values.secret ?? "";
    if (!editing && secret.length === 0) {
      setFormError(values.authKind === "password" ? "请输入登录密码" : "请输入私钥内容");
      return;
    }

    const raw = {
      name: values.name,
      address: values.address,
      port: values.port,
      username: values.username,
      authKind: values.authKind,
      secret: secret.length > 0 ? secret : undefined,
      passphrase: (values.passphrase ?? "").length > 0 ? values.passphrase : undefined,
      rotationPeriodDays: values.rotationPeriodDays ?? null,
      tagNames: values.tagNames ?? [],
      notes: values.notes ?? "",
    };
    const parsed = terminalInputSchema.safeParse(raw);
    if (!parsed.success) {
      setFormError(collectZodIssues(parsed.error)[0] ?? "表单校验失败");
      return;
    }

    const input: TerminalInput = parsed.data;
    setSaving(true);
    try {
      const result = editing
        ? await getApi().updateTerminal(terminal.id, input)
        : await getApi().createTerminal(teamId ?? "", input);
      message.success(editing ? "终端已更新" : "终端已创建");
      onSaved(result.terminal);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      cancelText="取消"
      confirmLoading={saving}
      okText={editing ? "保存" : "创建"}
      onCancel={onCancel}
      onOk={() => void handleSubmit()}
      open={open}
      title={editing ? `编辑终端：${terminal.name}` : "新建终端"}
      width={560}
    >
      <Form
        form={form}
        labelCol={{ span: 5 }}
        layout="horizontal"
        wrapperCol={{ span: 18 }}
        onValuesChange={(changed) => {
          // 密码和私钥是两种内容，切换认证方式时清掉，避免把私钥当密码提交。
          if ("authKind" in changed) {
            form.setFieldsValue({ secret: undefined, passphrase: undefined });
          }
        }}
      >
        <Form.Item label="名称" name="name" rules={[{ required: true, message: "请输入终端名称" }]}>
          <Input placeholder="例如：生产网 Web-1" />
        </Form.Item>
        <Form.Item
          label="地址"
          name="address"
          rules={[{ required: true, message: "请输入主机地址" }]}
        >
          <Input placeholder="IP 或主机名" />
        </Form.Item>
        <Form.Item label="端口" name="port" rules={[{ required: true, message: "请输入端口" }]}>
          <InputNumber max={65535} min={1} precision={0} style={{ width: 120 }} />
        </Form.Item>
        <Form.Item
          label="用户名"
          name="username"
          rules={[{ required: true, message: "请输入登录用户名" }]}
        >
          <Input placeholder="SSH 登录用户名" />
        </Form.Item>
        <Form.Item label="认证方式" name="authKind">
          <Radio.Group
            options={[
              { value: "password", label: "密码" },
              { value: "private_key", label: "私钥" },
            ]}
          />
        </Form.Item>
        <Form.Item label={authKind === "private_key" ? "私钥" : "密码"} name="secret">
          {authKind === "private_key" ? (
            <Input.TextArea
              autoSize={{ minRows: 6, maxRows: 14 }}
              placeholder={editing ? "留空表示保持不变" : "粘贴私钥内容（PEM 格式）"}
              spellCheck={false}
            />
          ) : (
            <Input.Password
              autoComplete="new-password"
              placeholder={editing ? "留空表示保持不变" : "输入登录密码"}
            />
          )}
        </Form.Item>
        {authKind === "private_key" ? (
          <Form.Item label="私钥口令" name="passphrase">
            <Input.Password autoComplete="new-password" placeholder="可选：私钥的口令" />
          </Form.Item>
        ) : null}
        <Form.Item
          label="凭据有效期"
          name="rotationPeriodDays"
          extra={
            <>
              每次更换密码或私钥后重新计时，到期前 {ROTATION_REMINDER_DAYS} 天开始提醒；
              留空表示不提醒。
              {rotationHint ? <br /> : null}
              {rotationHint}
            </>
          }
        >
          <RotationPeriodInput />
        </Form.Item>
        <Form.Item label="标签" name="tagNames">
          <TagSelect options={tagOptions} placeholder="输入标签后回车，可选择已有标签" />
        </Form.Item>
        <Form.Item label="备注" name="notes">
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} placeholder="可选" />
        </Form.Item>
      </Form>
      {formError ? <Alert showIcon type="error" message={formError} /> : null}
    </Modal>
  );
}
