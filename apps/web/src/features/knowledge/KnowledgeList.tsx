import { useState } from 'react';
import { Button, Skeleton } from 'antd';
import type { KnowledgePointDto, RecordingDto } from '@learnflow/shared';
import EmptyState from '../../components/EmptyState';
import ErrorState from '../../components/ErrorState';
import { useKnowledgePoints } from '../../hooks/useLearningContent';
import { getErrorMessage } from '../../lib/error-messages';
import LearningContentPending from '../learning/LearningContentPending';
import KnowledgeEditModal from './KnowledgeEditModal';

export default function KnowledgeList({
  recording,
  onRetry,
  retrying = false,
}: {
  recording: RecordingDto;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  const ready = recording.status === 'ready';
  const query = useKnowledgePoints(recording.id, ready);
  const [editing, setEditing] = useState<KnowledgePointDto | null>(null);

  if (!ready) {
    return <LearningContentPending recording={recording} onRetry={onRetry} retrying={retrying} />;
  }

  if (query.isPending) {
    return <Skeleton active title={false} paragraph={{ rows: 6 }} />;
  }

  if (query.isError) {
    return (
      <ErrorState
        description={getErrorMessage(query.error)}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const items = query.data ?? [];
  if (items.length === 0) {
    return (
      <EmptyState
        title="还没有知识点"
        description="本次录音没有抽取到可展示的知识点，可以重新整理或核对转写内容。"
      />
    );
  }

  return (
    <section aria-label="知识点列表" className="space-y-3">
      <p className="text-sm text-slate-500">共 {items.length} 条知识点 · 由 AI 自动抽取</p>
      <ol className="space-y-3">
        {items.map((item, index) => (
          <li
            key={item.id}
            className="rounded-lg border border-slate-100 bg-white px-4 py-3 shadow-sm"
          >
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-mono text-xs text-slate-400">{index + 1}</span>
              <h3 className="text-base font-semibold text-slate-800">{item.title}</h3>
              <Button
                type="link"
                size="small"
                className="ml-auto"
                aria-label={`编辑知识点：${item.title}`}
                onClick={() => setEditing(item)}
              >
                编辑
              </Button>
            </div>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-600">
              {item.content}
            </p>
          </li>
        ))}
      </ol>
      <KnowledgeEditModal
        recordingId={recording.id}
        knowledgePoint={editing}
        open={editing !== null}
        onClose={() => setEditing(null)}
      />
    </section>
  );
}