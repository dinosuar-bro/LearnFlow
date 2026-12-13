import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { App, Button, Card, Descriptions, Space, Spin, Tabs, Typography } from 'antd';
import type { FailedStage, RecordingStatus } from '@learnflow/shared';
import AudioPlayer from '../components/AudioPlayer';
import ErrorState from '../components/ErrorState';
import FailedBanner from '../components/FailedBanner';
import KnowledgeList from '../features/knowledge/KnowledgeList';
import DeleteConfirm from '../features/recordings/DeleteConfirm';
import StatusTag from '../features/recordings/StatusTag';
import FlashcardList from '../features/review/FlashcardList';
import TodoList from '../features/todo/TodoList';
import TranscriptPanel from '../features/transcript/TranscriptPanel';
import { recordingAudioUrl } from '../api/recordings';
import { useAudioPlayer } from '../hooks/useAudioPlayer';
import { usePolling } from '../hooks/usePolling';
import {
  useDeleteRecording,
  useRecording,
  useRetryTranscription,
} from '../hooks/useRecordings';
import { ApiError } from '../lib/http';
import {
  getErrorMessage,
  getRecordingErrorText,
  getStageLabel,
  normalizeFailedStage,
} from '../lib/error-messages';
import {
  formatDateTime,
  formatDurationMs,
  formatFileSize,
} from '../lib/format';

const { Paragraph, Text, Title } = Typography;

const PROCESSING_STATUSES: readonly RecordingStatus[] = [
  'uploaded',
  'transcribing',
  'structuring',
];

export default function RecordingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const query = useRecording(id);
  const deleteMutation = useDeleteRecording();
  const retryMutation = useRetryTranscription(id);
  const player = useAudioPlayer(id ? recordingAudioUrl(id) : '');
  const [deleting, setDeleting] = useState(false);
  const [audioDurationSec, setAudioDurationSec] = useState(0);
  // 失败时默认落到与失败阶段相关的 Tab，用户不用再自己找重试入口。
  const [tabKey, setTabKey] = useState('transcript');

  const status = query.data?.status;
  const isProcessing = status ? PROCESSING_STATUSES.includes(status) : false;

  usePolling({
    enabled: isProcessing,
    resetKey: status,
    onPoll: () => {
      void query.refetch();
    },
  });

  useEffect(() => {
    setAudioDurationSec(0);
  }, [id]);

  // 只在新进入一条失败录音时切换 Tab，之后允许用户自由切换，不被轮询覆盖。
  useEffect(() => {
    const stage = query.data?.status === 'failed' ? query.data.failedStage : null;
    if (stage === 'structuring') {
      setTabKey('knowledge');
    } else if (stage === 'transcribing') {
      setTabKey('transcript');
    }
  }, [id, query.data?.status, query.data?.failedStage]);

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

  const doRetry = async (stage: FailedStage, force: boolean) => {
    try {
      await retryMutation.mutateAsync({ stage, force });
      void message.success(stage === 'structuring' ? '已重新提交整理任务' : '已重新提交转写任务');
    } catch (error) {
      void message.error(getErrorMessage(error));
      void query.refetch();
    }
  };

  const handleRetry = async () => {
    if (!id) {
      return;
    }
    // 按 failed_stage 重试：转写失败只重跑 ASR，结构化失败只重跑整理，避免整条链路重跑。
    const stage = normalizeFailedStage(query.data?.failedStage ?? null);
    if (!stage) {
      return;
    }

    try {
      await retryMutation.mutateAsync({ stage });
      void message.success(stage === 'structuring' ? '已重新提交整理任务' : '已重新提交转写任务');
    } catch (error) {
      // 知识点被手动编辑过时，服务端拒绝直接覆盖，这里二次确认后再带 force 重试。
      if (error instanceof ApiError && error.code === 'CONFLICT' && stage === 'structuring') {
        modal.confirm({
          title: '重新整理会覆盖手动修改',
          content: error.message,
          okText: '仍然覆盖',
          cancelText: '取消',
          okButtonProps: { danger: true },
          onOk: () => doRetry(stage, true),
        });
        return;
      }
      void message.error(getErrorMessage(error));
      void query.refetch();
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
    return (
      <ErrorState
        description={getErrorMessage(query.error)}
        onRetry={() => void query.refetch()}
      />
    );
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

      <Card title="音频播放" className="shadow-sm">
        <AudioPlayer
          src={recordingAudioUrl(recording.id)}
          title={recording.originalFilename}
          player={player}
          onDurationChange={setAudioDurationSec}
        />
      </Card>

      <Card className="shadow-sm">
        {recording.status === 'failed' ? (
          <div className="mb-4">
            <FailedBanner
              recording={recording}
              onRetry={() => void handleRetry()}
              retrying={retryMutation.isPending}
            />
          </div>
        ) : null}
        <Tabs
          activeKey={tabKey}
          onChange={setTabKey}
          items={[
            {
              key: 'transcript',
              label: '转写',
              children: (
                <TranscriptPanel
                  recording={recording}
                  currentTimeMs={Math.round(player.currentTime * 1000)}
                  isPlaying={player.isPlaying}
                  onSeek={(seconds) => player.seekTo(seconds, true)}
                  onRetry={() => void handleRetry()}
                  retrying={retryMutation.isPending}
                />
              ),
            },
            {
              key: 'knowledge',
              label: '知识点',
              children: (
                <KnowledgeList
                  recording={recording}
                  onRetry={() => void handleRetry()}
                  retrying={retryMutation.isPending}
                />
              ),
            },
            {
              key: 'todos',
              label: '待办',
              children: (
                <TodoList
                  recording={recording}
                  onRetry={() => void handleRetry()}
                  retrying={retryMutation.isPending}
                />
              ),
            },
            {
              key: 'flashcards',
              label: '卡片',
              children: (
                <FlashcardList
                  recording={recording}
                  onRetry={() => void handleRetry()}
                  retrying={retryMutation.isPending}
                />
              ),
            },
          ]}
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
                children: recording.failedStage ? getStageLabel(recording.failedStage) : '—',
              },
              {
                key: 'errorCode',
                label: '错误说明',
                children: recording.errorCode
                  ? `${getRecordingErrorText(recording.errorCode)}（${recording.errorCode}）`
                  : '—',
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
            处理完成后会自动生成知识点、待办与复习卡片，可切换上方 Tab 查看；点击转写时间戳可定位播放。
          </Text>
        </Card>
      </div>
    </Space>
  );
}