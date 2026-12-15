import { useCallback, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { uploadRecording } from '../../api/recordings';

export interface UploadInput {
  file: File;
  title: string;
  language: string;
}

export function useUploadRecording() {
  const queryClient = useQueryClient();
  const controllerRef = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState(0);

  const mutation = useMutation({
    mutationFn: async (input: UploadInput) => {
      const controller = new AbortController();
      controllerRef.current = controller;
      setProgress(0);

      return uploadRecording({
        ...input,
        signal: controller.signal,
        onProgress: setProgress,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['recordings'] });
    },
    onSettled: () => {
      controllerRef.current = null;
    },
  });

  const cancel = useCallback(() => {
    controllerRef.current?.abort();
  }, []);

  const resetMutation = mutation.reset;
  const reset = useCallback(() => {
    resetMutation();
    setProgress(0);
  }, [resetMutation]);

  return {
    ...mutation,
    progress,
    cancel,
    reset,
  };
}