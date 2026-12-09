import type { FlashcardDto, ReviewRating, ReviewState } from '@learnflow/shared';
import { apiRequest } from '../lib/http';

export function fetchFlashcards(
  recordingId: string,
  reviewState?: ReviewState,
): Promise<FlashcardDto[]> {
  const query = reviewState ? `?reviewState=${encodeURIComponent(reviewState)}` : '';
  return apiRequest<FlashcardDto[]>(
    `/recordings/${encodeURIComponent(recordingId)}/flashcards${query}`,
  );
}

export function reviewFlashcard(id: string, rating: ReviewRating): Promise<FlashcardDto> {
  return apiRequest<FlashcardDto>(`/flashcards/${encodeURIComponent(id)}/reviews`, {
    method: 'POST',
    body: JSON.stringify({ rating }),
  });
}