import { Button } from 'antd';
import type { FailedStage } from '@learnflow/shared';
import { getStageActionLabel } from '../lib/error-messages';

/**
 * 失败重试按钮：按钮文案由失败阶段决定（转写/内容整理），
 * 阶段缺失时禁用，避免发出一个服务端必然拒绝的请求。
 */
export default function RetryButton({
  failedStage,
  onRetry,
  loading = false,
  size = 'small',
  danger = false,
}: {
  failedStage: FailedStage | null;
  onRetry?: () => void;
  loading?: boolean;
  size?: 'small' | 'middle';
  danger?: boolean;
}) {
  return (
    <Button
      size={size}
      danger={danger}
      loading={loading}
      disabled={!failedStage || !onRetry}
      onClick={onRetry}
      aria-label={failedStage ? getStageActionLabel(failedStage) : '重试'}
    >
      {getStageActionLabel(failedStage)}
    </Button>
  );
}