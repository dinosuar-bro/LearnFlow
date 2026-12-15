import { Skeleton } from 'antd';
import type { RecordingDto } from '@learnflow/shared';
import ProcessingStatus from '../../components/ProcessingStatus';

/** 录音尚未 ready 时统一展示处理状态；结构化失败时由 ProcessingStatus 提供重试入口。 */
export default function LearningContentPending({
  recording,
  onRetry,
  retrying = false,
}: {
  recording: RecordingDto;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  return (
    <div className="space-y-4">
      <ProcessingStatus
        recording={recording}
        status={recording.status}
        failedStage={recording.failedStage}
        errorMessage={recording.errorMessage}
        onRetry={onRetry}
        retrying={retrying}
      />
      {recording.status !== 'failed' ? (
        <Skeleton active title={false} paragraph={{ rows: 5 }} />
      ) : null}
    </div>
  );
}