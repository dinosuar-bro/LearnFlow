import { Button, Popconfirm } from 'antd';
import type { ReactNode } from 'react';

export default function DeleteConfirm({
  onConfirm,
  loading = false,
  disabled = false,
  children,
}: {
  onConfirm: () => void | Promise<void>;
  loading?: boolean;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <Popconfirm
      title="删除这条录音？"
      description="转写、知识点、待办、卡片与音频文件都会一并删除，无法恢复。"
      okText="删除"
      cancelText="取消"
      okButtonProps={{ danger: true, loading }}
      onConfirm={onConfirm}
      disabled={disabled}
    >
      {children ?? (
        <Button type="text" danger size="small" disabled={disabled} loading={loading}>
          删除
        </Button>
      )}
    </Popconfirm>
  );
}