import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject, SyntheticEvent } from 'react';

export interface AudioPlayerState {
  audioRef: RefObject<HTMLAudioElement>;
  isPlaying: boolean;
  isLoading: boolean;
  currentTime: number;
  duration: number;
  rate: number;
  error: string | null;
  toggle: () => Promise<void>;
  seek: (seconds: number) => void;
  seekTo: (seconds: number, autoplay?: boolean) => void;
  setRate: (rate: number) => void;
  handleLoadedMetadata: (event: SyntheticEvent<HTMLAudioElement>) => void;
  handleTimeUpdate: (event: SyntheticEvent<HTMLAudioElement>) => void;
  handlePlay: () => void;
  handlePause: () => void;
  handleEnded: () => void;
  handleWaiting: () => void;
  handleCanPlay: () => void;
  handleError: () => void;
}

export function useAudioPlayer(src: string): AudioPlayerState {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRateState] = useState(1);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setIsPlaying(false);
    setIsLoading(true);
    setCurrentTime(0);
    setDuration(0);
    setError(null);

    const audio = audioRef.current;
    if (audio) {
      audio.playbackRate = rate;
    }
    // 只随音源切换重置；rate 变化由 setRate 同步到元素。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  const toggle = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }

    if (audio.paused) {
      try {
        await audio.play();
      } catch {
        setError('浏览器阻止了播放，请再次点击播放按钮');
      }
    } else {
      audio.pause();
    }
  }, []);

  const seek = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      if (!audio || !Number.isFinite(seconds)) {
        return;
      }
      const max = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
      const next = Math.min(Math.max(seconds, 0), max || 0);
      audio.currentTime = next;
      setCurrentTime(next);
    },
    [duration],
  );

  const seekTo = useCallback(
    (seconds: number, autoplay = true) => {
      seek(seconds);
      if (autoplay && audioRef.current?.paused) {
        void audioRef.current.play().catch(() => setError('浏览器阻止了播放，请再次点击播放按钮'));
      }
    },
    [seek],
  );

  const setRate = useCallback((nextRate: number) => {
    setRateState(nextRate);
    if (audioRef.current) {
      audioRef.current.playbackRate = nextRate;
    }
  }, []);

  const handleLoadedMetadata = useCallback((event: SyntheticEvent<HTMLAudioElement>) => {
    const value = event.currentTarget.duration;
    setDuration(Number.isFinite(value) && value > 0 ? value : 0);
    setIsLoading(false);
  }, []);

  const handleTimeUpdate = useCallback((event: SyntheticEvent<HTMLAudioElement>) => {
    setCurrentTime(event.currentTarget.currentTime);
  }, []);

  const handlePlay = useCallback(() => setIsPlaying(true), []);
  const handlePause = useCallback(() => setIsPlaying(false), []);
  const handleEnded = useCallback(() => {
    setIsPlaying(false);
    if (audioRef.current) {
      audioRef.current.currentTime = 0;
    }
    setCurrentTime(0);
  }, []);
  const handleWaiting = useCallback(() => setIsLoading(true), []);
  const handleCanPlay = useCallback(() => setIsLoading(false), []);
  const handleError = useCallback(() => {
    setIsLoading(false);
    setError('音频加载失败，文件可能不存在或格式不受支持');
  }, []);

  return {
    audioRef,
    isPlaying,
    isLoading,
    currentTime,
    duration,
    rate,
    error,
    toggle,
    seek,
    seekTo,
    setRate,
    handleLoadedMetadata,
    handleTimeUpdate,
    handlePlay,
    handlePause,
    handleEnded,
    handleWaiting,
    handleCanPlay,
    handleError,
  };
}