import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, App, Button, Card, Descriptions, Space, Spin, Typography } from 'antd';
import AudioPlayer from '../components/AudioPlayer';
import ErrorState from '../components/ErrorState';
import DeleteConfirm from '../features/recordings/DeleteConfirm';
import StatusTag from '../features/recordings/StatusTag';
import { recordingAudioUrl } from '../api/recordings';
import { useDeleteRecording, useRecording } from '../hooks/useRecordings';
import { ApiError } from '../lib/http';
import { getErrorMessage } from '../lib/error-messages';
import {
  formatDateTime,
  formatDurationMs,
  formatFileSize,
} from '../lib/format';

const { Paragraph, Text, Title } = Typography;

export default function RecordingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const query = useRecording(id);
  const deleteMutation = useDeleteRecording();
  const [deleting, setDeleting] = useState(false);
  const [audioDurationSec, setAudioDurationSec] = useState(0);

  useEffect(() => {
    setAudioDurationSec(0);
  }, [id]);

  const handleDelete = async () => {
    if (!id) {
      return;
    }
    setDeleting(true);
    try {
      await deleteMutation.mutateAsync(id);
      void message.success('录音已删除');
      navigate('/');
    } catch (error) {
      void message.error(getErrorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  if (query.isPending) {
    return (
      <div className="flex justify-center py-20">
        <Spin size="large" aria-label="加载录音详情" />
      </div>
    );
  }

  if (query.isError) {
    const notFound = query.error instanceof ApiError && query.error.status === 404;
    if (notFound) {
      return (
        <ErrorState
          title="录音不存在"
          description="这条录音可能已被删除，或链接不正确。"
          onRetry={() => navigate('/')}
          actionLabel="返回录音列表"
        />
      );
    }
    return <ErrorState description={getErrorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }

  const recording = query.data;
  const displayDurationMs =
    audioDurationSec > 0 ? Math.round(audioDurationSec * 1000) : recording.durationMs;

  return (
    <Space direction="vertical" size="large" className="w-full">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Button type="link" className="!px-0" onClick={() => navigate('/')}>
            返回录音列表
          </Button>
          <div className="flex flex-wrap items-center gap-3">
            <Title level={2} className="!mb-0 break-all">
              {recording.title}
            </Title>
            <StatusTag status={recording.status} />
          </div>
          <Paragraph type="secondary" className="!mb-0 mt-1">
            时长 {formatDurationMs(displayDurationMs)} · {formatFileSize(recording.fileSizeBytes)} ·
            上传于 {formatDateTime(recording.createdAt)}
          </Paragraph>
        </div>

        <DeleteConfirm onConfirm={handleDelete} loading={deleting}>
          <Button danger loading={deleting}>
            删除录音
          </Button>
        </DeleteConfirm>
      </div>

      {recording.status === 'failed' ? (
        <Alert
          type="error"
          showIcon
          message="这条录音处理失败"
          description={
            recording.errorMessage ??
            `失败阶段：${recording.failedStage ?? '未知'}，错误码：${recording.errorCode ?? '未知'}`
          }
        />
      ) : null}

      <Card title="音频播放" className="shadow-sm">
        <AudioPlayer
          src={recordingAudioUrl(recording.id)}
          title={recording.originalFilename}
          onDurationChange={setAudioDurationSec}
        />
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="文件信息" className="shadow-sm">
          <Descriptions
            column={1}
            size="small"
            items={[
              { key: 'filename', label: '文件名', children: recording.originalFilename },
              {
                key: 'size',
                label: '大小',
                children: formatFileSize(recording.fileSizeBytes),
              },
              {
                key: 'duration',
                label: '时长',
                children: formatDurationMs(displayDurationMs),
              },
              { key: 'language', label: '语言', children: recording.language },
              { key: 'mime', label: '格式', children: recording.mimeType },
              {
                key: 'created',
                label: '上传时间',
                children: formatDateTime(recording.createdAt),
              },
            ]}
          />
        </Card>

        <Card title="处理状态" className="shadow-sm">
          <Descriptions
            column={1}
            size="small"
            items={[
              {
                key: 'status',
                label: '当前状态',
                children: <StatusTag status={recording.status} />,
              },
              {
                key: 'failedStage',
                label: '失败阶段',
                children: recording.failedStage ?? '—',
              },
              {
                key: 'errorCode',
                label: '错误码',
                children: recording.errorCode ?? '—',
              },
              {
                key: 'retryCount',
                label: '重试次数',
                children: String(recording.retryCount),
              },
              {
                key: 'updated',
                label: '最后更新',
                children: formatDateTime(recording.updatedAt),
              },
            ]}
          />
          <Text type="secondary" className="mt-3 block text-xs">
            当前版本先支持上传、列表、详情与播放；转写与结构化内容将在后续阶段接入。
          </Text>
        </Card>
      </div>
    </Space>
  );
}