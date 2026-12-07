import { useEffect } from 'react';
import { Alert, Button, Select, Slider, Typography } from 'antd';
import type { AudioPlayerState } from '../hooks/useAudioPlayer';
import { formatClock } from '../lib/format';

const { Text } = Typography;

const RATE_OPTIONS = [0.75, 1, 1.25, 1.5, 2].map((value) => ({
  value,
  label: `${value}×`,
}));

export default function AudioPlayer({
  src,
  title,
  player,
  onDurationChange,
}: {
  src: string;
  title?: string;
  player: AudioPlayerState;
  onDurationChange?: (seconds: number) => void;
}) {
  const sliderMax = player.duration > 0 ? player.duration : 0;

  useEffect(() => {
    if (player.duration > 0) {
      onDurationChange?.(player.duration);
    }
  }, [player.duration, onDurationChange]);

  return (
    <section aria-label="音频播放器" className="rounded-lg border border-slate-200 bg-white p-4">
      <audio
        ref={player.audioRef}
        src={src}
        preload="metadata"
        className="hidden"
        onLoadedMetadata={player.handleLoadedMetadata}
        onTimeUpdate={player.handleTimeUpdate}
        onPlay={player.handlePlay}
        onPause={player.handlePause}
        onEnded={player.handleEnded}
        onWaiting={player.handleWaiting}
        onCanPlay={player.handleCanPlay}
        onError={player.handleError}
      />

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="primary"
          onClick={() => void player.toggle()}
          aria-label={player.isPlaying ? '暂停音频' : '播放音频'}
        >
          {player.isPlaying ? '暂停' : '播放'}
        </Button>

        <Text className="min-w-[110px] tabular-nums text-slate-600" aria-live="off">
          {formatClock(player.currentTime)} / {formatClock(player.duration)}
        </Text>

        <div className="min-w-[200px] flex-1">
          <Slider
            min={0}
            max={sliderMax}
            step={0.1}
            value={Math.min(player.currentTime, sliderMax)}
            onChange={player.seek}
            disabled={sliderMax <= 0}
            tooltip={{ formatter: (value) => formatClock(value ?? 0) }}
            aria-label="播放进度"
          />
        </div>

        <Select
          size="small"
          value={player.rate}
          onChange={player.setRate}
          options={RATE_OPTIONS}
          aria-label="播放速度"
          className="w-20"
        />
      </div>

      {player.isLoading && !player.error ? (
        <Text type="secondary" className="mt-2 block text-xs">
          正在加载音频…
        </Text>
      ) : null}

      {title ? (
        <Text type="secondary" className="mt-2 block text-xs">
          {title}
        </Text>
      ) : null}

      {player.error ? (
        <Alert
          className="mt-3"
          type="error"
          showIcon
          message="音频不可用"
          description={player.error}
        />
      ) : null}
    </section>
  );
}