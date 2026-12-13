import { Alert, Button } from 'antd';
import type { FailedStage, RecordingStatus } from '@learnflow/shared';

export default function ProcessingStatus({
  status,
  failedStage,
  errorMessage,
  onRetry,
  retrying = false,
}: {
  status: RecordingStatus;
  failedStage: FailedStage | null;
  errorMessage: string | null;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  if (status === 'failed') {
    const isStructuring = failedStage === 'structuring';
    const canRetry = Boolean(failedStage) && Boolean(onRetry);
    return (
      <Alert
        type="error"
        showIcon
        message={isStructuring ? '内容整理失败' : '转写失败'}
        description={errorMessage ?? '处理过程中出现错误，请稍后重试。'}
        action={
          canRetry ? (
            <Button size="small" danger onClick={onRetry} loading={retrying}>
              {isStructuring ? '重试整理' : '重试转写'}
            </Button>
          ) : undefined
        }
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