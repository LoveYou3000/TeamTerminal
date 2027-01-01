/**
 * 文件面板底部的传输列表：进行中的带进度、速度和取消按钮；
 * 结束的显示结果，可以一键清除。没有传输时不渲染。
 */

import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  StopOutlined,
} from "@ant-design/icons";
import { Button, Progress, Typography } from "antd";
import { formatBytes, formatSpeed } from "../lib/format";
import type { TransferSnapshot } from "../sftp/SftpSession";

const STATUS_TEXT: Record<TransferSnapshot["status"], string> = {
  active: "传输中",
  done: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

function percent(transfer: TransferSnapshot): number {
  if (transfer.total <= 0) {
    return 0;
  }
  return Math.min(100, Math.floor((transfer.transferred / transfer.total) * 100));
}

function TransferRow({
  transfer,
  onCancel,
}: {
  transfer: TransferSnapshot;
  onCancel: (transferId: string) => void;
}) {
  const detail =
    transfer.status === "failed"
      ? transfer.error || STATUS_TEXT.failed
      : `${formatBytes(transfer.transferred)} / ${formatBytes(transfer.total)}`;

  return (
    <div className={`tt-sftp-transfer tt-sftp-transfer--${transfer.status}`}>
      <span className="tt-sftp-transfer-icon">
        {transfer.direction === "upload" ? <ArrowUpOutlined /> : <ArrowDownOutlined />}
      </span>
      <span className="tt-sftp-transfer-main">
        <span className="tt-sftp-transfer-head">
          <Typography.Text className="tt-sftp-transfer-name" ellipsis title={transfer.name}>
            {transfer.name}
          </Typography.Text>
          <span className="tt-sftp-transfer-status">
            {transfer.status === "active"
              ? formatSpeed(transfer.speed)
              : STATUS_TEXT[transfer.status]}
          </span>
          {transfer.status === "active" ? (
            <Button
              className="tt-sftp-transfer-cancel"
              icon={<StopOutlined />}
              onClick={() => onCancel(transfer.id)}
              size="small"
              title="取消"
              type="text"
            />
          ) : null}
        </span>
        {transfer.status === "active" ? (
          <Progress
            percent={percent(transfer)}
            showInfo={false}
            size="small"
            status="active"
            strokeColor="#2563eb"
          />
        ) : null}
        <span className={`tt-sftp-transfer-detail tt-sftp-transfer-detail--${transfer.status}`}>
          {transfer.status === "done" ? <CheckCircleOutlined /> : null}
          {transfer.status === "failed" ? <CloseCircleOutlined /> : null}
          {detail}
        </span>
      </span>
    </div>
  );
}

export function SftpTransfers({
  transfers,
  onCancel,
  onClear,
}: {
  transfers: TransferSnapshot[];
  onCancel: (transferId: string) => void;
  onClear: () => void;
}) {
  if (transfers.length === 0) {
    return null;
  }
  const active = transfers.filter((transfer) => transfer.status === "active").length;
  const finished = transfers.length - active;

  return (
    <div className="tt-sftp-transfers">
      <div className="tt-sftp-transfers-head">
        <span>传输{active > 0 ? `（${active} 个进行中）` : ""}</span>
        {finished > 0 ? (
          <Button onClick={onClear} size="small" type="link">
            清除已结束
          </Button>
        ) : null}
      </div>
      {transfers.map((transfer) => (
        <TransferRow key={transfer.id} onCancel={onCancel} transfer={transfer} />
      ))}
    </div>
  );
}
