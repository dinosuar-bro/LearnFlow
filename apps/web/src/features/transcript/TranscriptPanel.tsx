import { Skeleton } from 'antd';
import type { RecordingDto, RecordingStatus } from '@learnflow/shared';
import EmptyState from '../../components/EmptyState';
import ErrorState from '../../components/ErrorState';
import ProcessingStatus from '../../components/ProcessingStatus';
import { useTranscript } from '../../hooks/useTranscript';
import { getErrorMessage } from '../../lib/error-messages';
import SegmentList from './SegmentList';

const TRANSCRIPT_STATUSES = new Set<RecordingStatus>([
  'transcribed',
  'structuring',
  'ready',
  'failed',
]);

export default function TranscriptPanel({
  recording,
  currentTimeMs,
  isPlaying,
  onSeek,
  onRetry,
  retrying = false,
}: {
  recording: RecordingDto;
  currentTimeMs: number;
  isPlaying: boolean;
  onSeek: (seconds: number) => void;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  const enabled = TRANSCRIPT_STATUSES.has(recording.status);
  const transcript = useTranscript(recording.id, enabled);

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

      {!enabled || transcript.isPending ? (
        <Skeleton active title={false} paragraph={{ rows: 6 }} />
      ) : transcript.isError ? (
        <ErrorState
          description={getErrorMessage(transcript.error)}
          onRetry={() => void transcript.refetch()}
        />
      ) : transcript.data ? (
        <SegmentList
          segments={transcript.data.segments}
          currentTimeMs={currentTimeMs}
          isPlaying={isPlaying}
          onSeek={onSeek}
        />
      ) : recording.status === 'failed' ? null : (
        <EmptyState title="转写尚未生成" description="请稍后刷新页面重试。" />
      )}
    </div>
  );
}