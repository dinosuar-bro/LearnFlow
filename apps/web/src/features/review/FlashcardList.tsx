import { App, Skeleton } from 'antd';
import type { RecordingDto } from '@learnflow/shared';
import EmptyState from '../../components/EmptyState';
import ErrorState from '../../components/ErrorState';
import { useFlashcards, useReviewFlashcard } from '../../hooks/useLearningContent';
import { getErrorMessage } from '../../lib/error-messages';
import LearningContentPending from '../learning/LearningContentPending';
import FlashcardReview from './FlashcardReview';

export default function FlashcardList({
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
  const query = useFlashcards(recording.id, ready);
  const mutation = useReviewFlashcard(recording.id);

  if (!ready) {
    return <LearningContentPending recording={recording} onRetry={onRetry} retrying={retrying} />;
  }

  if (query.isPending) {
    return <Skeleton active title={false} paragraph={{ rows: 5 }} />;
  }

  if (query.isError) {
    return (
      <ErrorState
        description={getErrorMessage(query.error)}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const cards = query.data ?? [];
  if (cards.length === 0) {
    return (
      <EmptyState
        title="还没有复习卡片"
        description="本次录音没有抽取到可复习的卡片，可以先阅读知识点和待办。"
      />
    );
  }

  return (
    <section aria-label="复习卡片列表" className="space-y-3">
      <p className="text-sm text-slate-500">
        共 {cards.length} 张卡片 · 先翻面回忆答案，再按实际记忆程度自评
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        {cards.map((card, index) => (
          <FlashcardReview
            key={card.id}
            card={card}
            index={index}
            reviewing={mutation.isPending && mutation.variables?.id === card.id}
            onReview={(rating) => {
              mutation.mutate(
                { id: card.id, rating },
                {
                  onError: (error) => {
                    void message.error(getErrorMessage(error));
                  },
                },
              );
            }}
          />
        ))}
      </div>
    </section>
  );
}