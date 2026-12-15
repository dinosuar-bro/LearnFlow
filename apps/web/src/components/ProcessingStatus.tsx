import { Alert } from 'antd';
import type { FailedStage, RecordingStatus } from '@learnflow/shared';
import FailedBanner from './FailedBanner';

export default function ProcessingStatus({
  recording,
  status,
  failedStage,
  errorMessage,
  onRetry,
  retrying = false,
}: {
  recording?: Parameters<typeof FailedBanner>[0]['recording'];
  status: RecordingStatus;
  failedStage: FailedStage | null;
  errorMessage: string | null;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  if (status === 'failed') {
    if (recording && recording.status === 'failed') {
      return <FailedBanner recording={recording} onRetry={onRetry} retrying={retrying} />;
    }
    return (
      <Alert
        type="error"
        showIcon
        message={failedStage === 'structuring' ? '内容整理失败' : '转写失败'}
        description={errorMessage ?? '处理过程中出现错误，请稍后重试。'}
      />
    );
  }

  if (status === 'uploaded') {
    return (
      <Alert
        type="info"
        showIcon
        message="已上传，等待转写"
        description="任务已进入队列，页面会自动刷新状态。"
      />
    );
  }

  if (status === 'transcribing') {
    return (
      <Alert
        type="info"
        showIcon
        message="正在转写…"
        description="页面会自动刷新状态，请稍候。"
      />
    );
  }

  if (status === 'structuring') {
    return (
      <Alert
        type="info"
        showIcon
        message="正在整理学习内容…"
        description="页面会自动刷新状态，请稍候。"
      />
    );
  }

  return null;
}