import { useState } from 'react';
import { App, Button, Skeleton, Space, Tooltip } from 'antd';
import type { KnowledgePointDto, RecordingDto } from '@learnflow/shared';
import EmptyState from '../../components/EmptyState';
import ErrorState from '../../components/ErrorState';
import { useKnowledgePoints, useMoveKnowledgePoint } from '../../hooks/useLearningContent';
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
  const { message } = App.useApp();
  const ready = recording.status === 'ready';
  const query = useKnowledgePoints(recording.id, ready);
  const moveMutation = useMoveKnowledgePoint(recording.id);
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

  const handleMove = (item: KnowledgePointDto, direction: 'up' | 'down') => {
    moveMutation.mutate(
      { id: item.id, direction },
      {
        onError: (error) => {
          void message.error(getErrorMessage(error));
        },
      },
    );
  };

  const editedCount = items.filter((item) => item.manuallyEditedAt).length;

  return (
    <section aria-label="知识点列表" className="space-y-3">
      <p className="text-sm text-slate-500">
        共 {items.length} 条知识点 · 由 AI 自动抽取
        {editedCount > 0 ? ` · ${editedCount} 条已手动编辑` : ''}
      </p>
      <ol className="space-y-3">
        {items.map((item, index) => {
          const moving = moveMutation.isPending && moveMutation.variables?.id === item.id;
          const isFirst = index === 0;
          const isLast = index === items.length - 1;
          return (
            <li
              key={item.id}
              className="rounded-lg border border-slate-100 bg-white px-4 py-3 shadow-sm"
            >
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-mono text-xs text-slate-400">{index + 1}</span>
                <h3 className="text-base font-semibold text-slate-800">{item.title}</h3>
                {item.manuallyEditedAt ? (
                  <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-700">
                    已手动编辑
                  </span>
                ) : null}
                <Space size={0} className="ml-auto">
                  <Tooltip title={isFirst ? '已是第一条' : '上移'}>
                    <Button
                      type="text"
                      size="small"
                      aria-label={`上移知识点：${item.title}`}
                      disabled={isFirst || moving}
                      onClick={() => handleMove(item, 'up')}
                    >
                      上移
                    </Button>
                  </Tooltip>
                  <Tooltip title={isLast ? '已是最后一条' : '下移'}>
                    <Button
                      type="text"
                      size="small"
                      aria-label={`下移知识点：${item.title}`}
                      disabled={isLast || moving}
                      onClick={() => handleMove(item, 'down')}
                    >
                      下移
                    </Button>
                  </Tooltip>
                  <Button
                    type="link"
                    size="small"
                    aria-label={`编辑知识点：${item.title}`}
                    onClick={() => setEditing(item)}
                  >
                    编辑
                  </Button>
                </Space>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-600">
                {item.content}
              </p>
            </li>
          );
        })}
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