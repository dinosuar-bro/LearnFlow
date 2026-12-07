import { useState } from 'react';
import { App, Button, Card, Segmented, Space, Typography } from 'antd';
import type { RecordingStatus } from '@learnflow/shared';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import RecordingTable from '../features/recordings/RecordingTable';
import UploadPanel from '../features/upload/UploadPanel';
import { useDeleteRecording, useRecordings } from '../hooks/useRecordings';
import { getErrorMessage } from '../lib/error-messages';

const { Paragraph, Title } = Typography;

type StatusFilter = 'all' | 'uploaded' | 'ready' | 'failed';

const FILTER_OPTIONS: Array<{ label: string; value: StatusFilter }> = [
  { label: '全部', value: 'all' },
  { label: '待处理', value: 'uploaded' },
  { label: '已完成', value: 'ready' },
  { label: '失败', value: 'failed' },
];

function toStatus(filter: StatusFilter): RecordingStatus | undefined {
  return filter === 'all' ? undefined : filter;
}

export default function RecordingListPage() {
  const { message } = App.useApp();
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const query = useRecordings(toStatus(filter));
  const deleteMutation = useDeleteRecording();

  const recordings = query.data?.pages.flatMap((page) => page.items) ?? [];

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await deleteMutation.mutateAsync(id);
      void message.success('录音已删除');
    } catch (error) {
      void message.error(getErrorMessage(error));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <Space direction="vertical" size="large" className="w-full">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Title level={2} className="!mb-1">
            我的录音
          </Title>
          <Paragraph type="secondary" className="!mb-0">
            上传课堂录音，管理音频与后续学习内容。
          </Paragraph>
        </div>
        <UploadPanel />
      </div>

      <Card className="shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <Segmented
            value={filter}
            onChange={(value) => setFilter(value as StatusFilter)}
            options={FILTER_OPTIONS}
            aria-label="按状态筛选"
          />
          <Paragraph type="secondary" className="!mb-0 text-sm">
            已加载 {recordings.length} 条
          </Paragraph>
        </div>

        {query.isError ? (
          <ErrorState
            description={getErrorMessage(query.error)}
            onRetry={() => void query.refetch()}
          />
        ) : query.isPending ? (
          <RecordingTable
            items={[]}
            loading
            deletingId={deletingId}
            onDelete={handleDelete}
          />
        ) : recordings.length === 0 ? (
          <EmptyState
            title={filter === 'all' ? '还没有录音' : '没有符合筛选条件的录音'}
            description={
              filter === 'all'
                ? '点击右上角「上传录音」，选择一段课堂音频开始。'
                : '切换筛选条件，或上传新的课堂录音。'
            }
          />
        ) : (
          <>
            <RecordingTable
              items={recordings}
              loading={query.isFetching && !query.isFetchingNextPage}
              deletingId={deletingId}
              onDelete={handleDelete}
            />

            {query.hasNextPage ? (
              <div className="mt-4 flex justify-center">
                <Button
                  onClick={() => void query.fetchNextPage()}
                  loading={query.isFetchingNextPage}
                >
                  加载更多
                </Button>
              </div>
            ) : null}
          </>
        )}
      </Card>
    </Space>
  );
}