import type { TranscriptSegmentDto } from '@learnflow/shared';
import EmptyState from '../../components/EmptyState';
import { formatClock } from '../../lib/format';

export default function SegmentList({
  segments,
  currentTimeMs,
  isPlaying,
  onSeek,
}: {
  segments: TranscriptSegmentDto[];
  currentTimeMs: number;
  isPlaying: boolean;
  onSeek: (seconds: number) => void;
}) {
  if (segments.length === 0) {
    return <EmptyState title="暂无转写内容" description="音频中可能没有说话内容。" />;
  }

  return (
    <section aria-label="转写分段">
      <p className="mb-2 text-sm text-slate-500">
        共 {segments.length} 段 · 点击时间戳定位播放
      </p>
      <ol className="max-h-[58vh] list-none space-y-1 overflow-y-auto pr-1">
        {segments.map((segment) => {
          const active =
            (isPlaying || currentTimeMs > 0) &&
            currentTimeMs >= segment.startMs &&
            currentTimeMs < segment.endMs;
          return (
            <li key={segment.id}>
              <button
                type="button"
                onClick={() => onSeek(segment.startMs / 1000)}
                aria-current={active ? 'true' : undefined}
                className={`flex w-full gap-3 rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
                  active
                    ? 'border-cyan-200 bg-cyan-50'
                    : 'border-transparent hover:bg-slate-50'
                }`}
              >
                <span className="w-14 shrink-0 pt-0.5 font-mono text-xs tabular-nums text-blue-600">
                  {formatClock(segment.startMs / 1000)}
                </span>
                <span className="min-w-0 flex-1 text-sm leading-6 text-slate-700">
                  {segment.text}
                </span>
                {active ? (
                  <span className="shrink-0 pt-0.5 text-xs text-cyan-700">
                    {isPlaying ? '正在播放' : '当前段落'}
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}