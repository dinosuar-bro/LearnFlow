import { Alert, Space } from 'antd';
import type { RecordingDto } from '@learnflow/shared';
import {
  getFailureHint,
  getRecordingErrorText,
  getStageLabel,
  normalizeFailedStage,
} from '../lib/error-messages';
import RetryButton from './RetryButton';

/**
 * 录音失败横幅：标题按失败阶段区分，正文优先展示服务端中文错误，
 * 下方补充「怎么处理」的建议和重试按钮；errorCode 以标签形式保留，便于排查与反馈。
 */
export default function FailedBanner({
  recording,
  onRetry,
  retrying = false,
}: {
  recording: RecordingDto;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  const failedStage = normalizeFailedStage(recording.failedStage);
  const description = recording.errorMessage?.trim() || getRecordingErrorText(recording.errorCode);

  return (
    <Alert
      type="error"
      showIcon
      message={`${getStageLabel(failedStage)}失败`}
      description={
        <div className="space-y-2">
          <p className="!mb-0">{description}</p>
          <p className="!mb-0 text-xs text-slate-500">{getFailureHint(recording.errorCode)}</p>
          <Space size="small" wrap>
            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-500">
              {recording.errorCode ?? 'UNKNOWN'}
            </span>
            <span className="text-xs text-slate-400">
              已自动重试 {recording.retryCount} 次
            </span>
          </Space>
        </div>
      }
      action={
        <RetryButton
          failedStage={failedStage}
          onRetry={onRetry}
          loading={retrying}
          danger
        />
      }
    />
  );
}