import type { TodoDto, TodoStatus } from '@learnflow/shared';
import { apiRequest } from '../lib/http';

export function fetchTodos(recordingId: string, status?: TodoStatus): Promise<TodoDto[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  return apiRequest<TodoDto[]>(`/recordings/${encodeURIComponent(recordingId)}/todos${query}`);
}

export function updateTodoStatus(id: string, status: TodoStatus): Promise<TodoDto> {
  return apiRequest<TodoDto>(`/todos/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}