import { useEffect, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Form,
  Input,
  Modal,
  Progress,
  Select,
  Space,
  Typography,
  Upload,
} from 'antd';
import { MAX_AUDIO_BYTES, TEXT_LIMITS } from '@learnflow/shared';
import type { RecordingDto } from '@learnflow/shared';
import { getErrorMessage } from '../../lib/error-messages';
import { formatFileSize } from '../../lib/format';
import { useUploadRecording } from './useUpload';

const { Dragger } = Upload;
const { Paragraph, Text } = Typography;

const ACCEPTED_EXTENSIONS = ['mp3', 'm4a', 'wav', 'webm'];

const LANGUAGE_OPTIONS = [
  { value: 'zh-CN', label: '中文（zh-CN）' },
  { value: 'en-US', label: '英文（en-US）' },
];

function fileExtension(filename: string): string {
  return filename.split('.').pop()?.toLowerCase() ?? '';
}

function titleFromFilename(filename: string): string {
  return filename.replace(/\.[^.]+$/, '').slice(0, TEXT_LIMITS.recordingTitle);
}

export default function UploadPanel({
  onUploaded,
}: {
  onUploaded?: (recording: RecordingDto) => void;
}) {
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form] = Form.useForm<{ title: string; language: string }>();
  const { mutateAsync, isPending, progress, cancel, reset } = useUploadRecording();

  useEffect(() => {
    if (open) {
      form.resetFields();
      form.setFieldsValue({ title: '', language: 'zh-CN' });
      setFile(null);
      setError(null);
      reset();
    }
  }, [open, form, reset]);

  const openModal = () => setOpen(true);

  const closeModal = () => {
    if (isPending) {
      return;
    }
    setOpen(false);
  };

  const handleBeforeUpload = (candidate: File) => {
    const extension = fileExtension(candidate.name);
    if (!ACCEPTED_EXTENSIONS.includes(extension)) {
      void message.error('仅支持 mp3、m4a、wav、webm 格式');
      return Upload.LIST_IGNORE;
    }
    if (candidate.size > MAX_AUDIO_BYTES) {
      void message.error('音频文件不能超过 200 MB');
      return Upload.LIST_IGNORE;
    }
    if (candidate.size <= 0) {
      void message.error('音频文件不能为空');
      return Upload.LIST_IGNORE;
    }

    setFile(candidate);
    setError(null);
    form.setFieldValue('title', titleFromFilename(candidate.name));
    return Upload.LIST_IGNORE;
  };

  const handleSubmit = async () => {
    let values: { title: string; language: string };
    try {
      values = await form.validateFields();
    } catch {
      return;
    }

    if (!file) {
      setError('请先选择音频文件');
      return;
    }

    setError(null);
    try {
      const recording = await mutateAsync({
        file,
        title: values.title.trim(),
        language: values.language,
      });
      void message.success('上传成功');
      setOpen(false);
      onUploaded?.(recording);
    } catch (uploadError) {
      if (uploadError instanceof DOMException && uploadError.name === 'AbortError') {
        void message.info('已取消上传');
        return;
      }
      setError(getErrorMessage(uploadError));
    }
  };

  const handleCancelUpload = () => {
    cancel();
    reset();
    setError(null);
    setOpen(false);
  };

  return (
    <>
      <Button type="primary" onClick={openModal}>
        上传录音
      </Button>

      <Modal
        title="上传课堂录音"
        open={open}
        onCancel={closeModal}
        maskClosable={!isPending}
        closable={!isPending}
        width={580}
        footer={
          <Space>
            {isPending ? (
              <Button onClick={handleCancelUpload}>取消上传</Button>
            ) : (
              <Button onClick={closeModal}>取消</Button>
            )}
            <Button type="primary" loading={isPending} onClick={() => void handleSubmit()}>
              {isPending ? '上传中' : '开始上传'}
            </Button>
          </Space>
        }
      >
        <Form
          form={form}
          layout="vertical"
          initialValues={{ title: '', language: 'zh-CN' }}
          onFinish={() => void handleSubmit()}
        >
          <Form.Item label="音频文件" required>
            <Dragger
              accept=".mp3,.m4a,.wav,.webm,audio/*"
              maxCount={1}
              showUploadList={false}
              beforeUpload={handleBeforeUpload}
              disabled={isPending}
            >
              <Paragraph className="!mb-1">
                {file ? `已选择：${file.name}` : '点击或拖拽音频到此处'}
              </Paragraph>
              <Text type="secondary">
                支持 mp3 / m4a / wav / webm，单文件不超过 200 MB
              </Text>
              {file ? (
                <Text className="mt-2 block" type="secondary">
                  {formatFileSize(file.size)}
                </Text>
              ) : null}
            </Dragger>
          </Form.Item>

          <Form.Item
            label="录音标题"
            name="title"
            rules={[
              { required: true, whitespace: true, message: '请填写录音标题' },
              { max: TEXT_LIMITS.recordingTitle, message: '标题不能超过 200 个字符' },
            ]}
          >
            <Input
              placeholder="例如：第 7 讲 条件概率"
              maxLength={TEXT_LIMITS.recordingTitle}
              showCount
              disabled={isPending}
            />
          </Form.Item>

          <Form.Item label="语言" name="language">
            <Select options={LANGUAGE_OPTIONS} disabled={isPending} />
          </Form.Item>

          {isPending || progress > 0 ? (
            <Progress
              percent={progress}
              status={error ? 'exception' : progress >= 100 ? 'success' : 'active'}
              aria-label="上传进度"
            />
          ) : null}

          {error ? (
            <Alert
              type="error"
              showIcon
              message="上传失败"
              description={error}
              className="mt-2"
            />
          ) : null}
        </Form>
      </Modal>
    </>
  );
}