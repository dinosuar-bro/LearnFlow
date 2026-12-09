import { useState } from 'react';
import { Button, Tag } from 'antd';
import type { FlashcardDto, ReviewRating, ReviewState } from '@learnflow/shared';

const STATE_META: Record<ReviewState, { label: string; color: string }> = {
  new: { label: '未复习', color: 'default' },
  known: { label: '认识', color: 'success' },
  fuzzy: { label: '模糊', color: 'warning' },
  unknown: { label: '不认识', color: 'error' },
};

const RATINGS: Array<{ value: ReviewRating; label: string; danger?: boolean }> = [
  { value: 'known', label: '认识' },
  { value: 'fuzzy', label: '模糊' },
  { value: 'unknown', label: '不认识', danger: true },
];

/** 单张卡片：先翻面查看答案，再选择自评；自评结果由父组件提交。 */
export default function FlashcardReview({
  card,
  index,
  reviewing,
  onReview,
}: {
  card: FlashcardDto;
  index: number;
  reviewing: boolean;
  onReview: (rating: ReviewRating) => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const state = STATE_META[card.reviewState] ?? STATE_META.new;

  return (
    <article
      className="rounded-lg border border-slate-100 bg-white px-4 py-3 shadow-sm"
      aria-label={`第 ${index + 1} 张卡片`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-xs text-slate-400">第 {index + 1} 张</span>
        <div className="flex items-center gap-2">
          <Tag color={state.color}>{state.label}</Tag>
          <span className="text-xs text-slate-400">已复习 {card.reviewCount} 次</span>
        </div>
      </div>

      <p className="mt-2 text-sm font-medium leading-6 text-slate-800">{card.front}</p>

      {revealed ? (
        <div className="mt-2 space-y-3">
          <p className="whitespace-pre-wrap rounded-md bg-slate-50 px-3 py-2 text-sm leading-6 text-slate-700">
            {card.back}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-500">这次记得怎么样？</span>
            <div role="group" aria-label="卡片自评" className="flex flex-wrap gap-2">
              {RATINGS.map((rating) => (
                <Button
                  key={rating.value}
                  size="small"
                  danger={rating.danger}
                  type={rating.value === 'known' ? 'primary' : 'default'}
                  loading={reviewing}
                  onClick={() => onReview(rating.value)}
                >
                  {rating.label}
                </Button>
              ))}
            </div>
            <Button
              size="small"
              type="link"
              onClick={() => setRevealed(false)}
              aria-expanded="true"
            >
              收起答案
            </Button>
          </div>
        </div>
      ) : (
        <Button
          size="small"
          className="mt-3"
          onClick={() => setRevealed(true)}
          aria-expanded="false"
        >
          翻开卡片
        </Button>
      )}
    </article>
  );
}