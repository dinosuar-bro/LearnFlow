import { useState } from 'react';
import { App, Checkbox, Skeleton } from 'antd';
import type { RecordingDto, TodoDto } from '@learnflow/shared';
import EmptyState from '../../components/EmptyState';
import ErrorState from '../../components/ErrorState';
import { useTodos, useUpdateTodo } from '../../hooks/useLearningContent';
import { getErrorMessage } from '../../lib/error-messages';
import LearningContentPending from '../learning/LearningContentPending';
import TodoFilter, { type TodoFilterValue } from './TodoFilter';

export default function TodoList({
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
  const query = useTodos(recording.id, ready);
  const mutation = useUpdateTodo(recording.id);
  const [filter, setFilter] = useState<TodoFilterValue>('all');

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

  const todos = query.data ?? [];
  if (todos.length === 0) {
    return (
      <EmptyState
        title="还没有待办"
        description="本次录音没有抽取到明确的课后任务，可以先阅读知识点或复习卡片。"
      />
    );
  }

  const filtered = todos.filter((todo) => filter === 'all' || todo.status === filter);
  const pendingCount = todos.filter((todo) => todo.status === 'pending').length;
  const completedCount = todos.length - pendingCount;

  const handleToggle = (todo: TodoDto, checked: boolean) => {
    mutation.mutate(
      { id: todo.id, status: checked ? 'completed' : 'pending' },
      {
        onError: (error) => {
          void message.error(getErrorMessage(error));
        },
      },
    );
  };

  return (
    <section aria-label="待办列表" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TodoFilter value={filter} onChange={setFilter} />
        <p className="text-sm text-slate-500">
          待完成 {pendingCount} 条 · 已完成 {completedCount} 条
        </p>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="没有符合筛选的待办"
          description={filter === 'completed' ? '还没有完成的待办。' : '待办都已完成。'}
        />
      ) : (
        <ul className="space-y-2">
          {filtered.map((todo) => {
            const completing = mutation.isPending && mutation.variables?.id === todo.id;
            const completed = todo.status === 'completed';
            return (
              <li
                key={todo.id}
                className="rounded-lg border border-slate-100 bg-white px-4 py-3 shadow-sm"
              >
                <Checkbox
                  checked={completed}
                  disabled={completing}
                  onChange={(event) => handleToggle(todo, event.target.checked)}
                >
                  <span
                    className={
                      completed
                        ? 'text-sm text-slate-400 line-through'
                        : 'text-sm font-medium text-slate-800'
                    }
                  >
                    {todo.title}
                  </span>
                </Checkbox>
                {todo.detail ? (
                  <p className="mt-1 whitespace-pre-wrap pl-6 text-sm leading-6 text-slate-500">
                    {todo.detail}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}