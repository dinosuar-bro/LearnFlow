import { Tag } from 'antd';
import type { RecordingStatus } from '@learnflow/shared';

const STATUS_META: Record<RecordingStatus, { label: string; color: string }> = {
  uploaded: { label: '待处理', color: 'default' },
  transcribing: { label: '转写中', color: 'processing' },
  transcribed: { label: '已转写', color: 'cyan' },
  structuring: { label: '结构化中', color: 'processing' },
  ready: { label: '已完成', color: 'success' },
  failed: { label: '失败', color: 'error' },
};

export default function StatusTag({ status }: { status: RecordingStatus }) {
  const meta = STATUS_META[status] ?? { label: status, color: 'default' };
  return <Tag color={meta.color}>{meta.label}</Tag>;
}