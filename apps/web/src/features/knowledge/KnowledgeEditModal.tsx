import { useEffect } from 'react';
import { App, Form, Input, Modal } from 'antd';
import { TEXT_LIMITS, type KnowledgePointDto } from '@learnflow/shared';
import { useUpdateKnowledgePoint } from '../../hooks/useLearningContent';
import { ApiError } from '../../lib/http';
import { getErrorMessage } from '../../lib/error-messages';

interface KnowledgeEditValues {
  title: string;
  content: string;
}

/**
 * 知识点编辑弹窗：只提交脏字段，未修改时直接关闭不发请求。
 * 校验与服务端一致（非空、长度上限），服务端 400 的明细回显到对应字段。
 */
export default function KnowledgeEditModal({
  recordingId,
  knowledgePoint,
  open,
  onClose,
}: {
  recordingId: string;
  knowledgePoint: KnowledgePointDto | null;
  open: boolean;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const [form] = Form.useForm<KnowledgeEditValues>();
  const mutation = useUpdateKnowledgePoint(recordingId);

  useEffect(() => {
    if (open && knowledgePoint) {
      form.setFieldsValue({
        title: knowledgePoint.title,
        content: knowledgePoint.content,
      });
    }
  }, [form, knowledgePoint, open]);

  const handleSubmit = async () => {
    if (!knowledgePoint) {
      return;
    }
    const values = await form.validateFields();
    const payload: { title?: string; content?: string; expectedUpdatedAt?: string } = {};
    const nextTitle = values.title.trim();
    if (nextTitle !== knowledgePoint.title) {
      payload.title = nextTitle;
    }
    if (values.content !== knowledgePoint.content) {
      payload.content = values.content;
    }
    if (Object.keys(payload).length === 0) {
      onClose();
      return;
    }
    // 乐观锁：带上打开弹窗时读到的版本，服务端发现已被其他页面改过时返回 409。
    payload.expectedUpdatedAt = knowledgePoint.updatedAt;

    try {
      await mutation.mutateAsync({ id: knowledgePoint.id, payload });
      void message.success('知识点已保存');
      onClose();
    } catch (error) {
      if (error instanceof ApiError && error.code === 'CONFLICT') {
        void message.warning('这条知识点已被其他页面修改，已为你刷新到最新内容，请确认后重新保存');
        onClose();
        return;
      }
      void message.error(getErrorMessage(error));
    }
  };

  return (
    <Modal
      open={open}
      title="编辑知识点"
      okText="保存"
      cancelText="取消"
      confirmLoading={mutation.isPending}
      onOk={() => void handleSubmit()}
      onCancel={onClose}
      destroyOnHidden
      maskClosable={!mutation.isPending}
    >
      <Form form={form} layout="vertical" requiredMark={false} disabled={mutation.isPending}>
        <Form.Item
          name="title"
          label="标题"
          rules={[
            { required: true, whitespace: true, message: '请输入标题' },
            {
              max: TEXT_LIMITS.knowledgePointTitle,
              message: `标题不能超过 ${TEXT_LIMITS.knowledgePointTitle} 个字符`,
            },
          ]}
        >
          <Input placeholder="一句话概括这个知识点" showCount maxLength={TEXT_LIMITS.knowledgePointTitle} />
        </Form.Item>
        <Form.Item
          name="content"
          label="内容"
          rules={[
            { required: true, whitespace: true, message: '请输入内容' },
            {
              max: TEXT_LIMITS.knowledgePointContent,
              message: `内容不能超过 ${TEXT_LIMITS.knowledgePointContent} 个字符`,
            },
          ]}
        >
          <Input.TextArea
            autoSize={{ minRows: 6, maxRows: 16 }}
            placeholder="补充讲解、公式或例子"
            showCount
            maxLength={TEXT_LIMITS.knowledgePointContent}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}