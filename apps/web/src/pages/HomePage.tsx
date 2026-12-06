import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Descriptions, Space, Tag, Typography } from 'antd';
import { fetchHealth } from '../api/health';
import { getErrorMessage } from '../lib/error-messages';

const { Paragraph, Text, Title } = Typography;

export default function HomePage() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    retry: 1,
  });

  const healthTag = health.isPending ? (
    <Tag>检查中</Tag>
  ) : health.isError ? (
    <Tag color="red">不可用</Tag>
  ) : (
    <Tag color="green">{health.data?.status === 'ok' ? '正常' : '未知'}</Tag>
  );

  return (
    <Space direction="vertical" size="large" className="w-full">
      <Card>
        <Title level={2} className="!mb-3">
          P1 工程底座已就绪
        </Title>
        <Paragraph>
          共享契约、Prisma 数据层、Express 健康检查与前端路由已接通。P2
          将接入录音上传、列表与详情播放。
        </Paragraph>

        <Descriptions
          column={1}
          size="small"
          items={[
            { key: 'health', label: '后端健康检查', children: healthTag },
            { key: 'db', label: '数据层', children: 'Prisma 7 + SQLite' },
            { key: 'next', label: '下一步', children: '录音上传与列表（P2）' },
          ]}
        />

        {health.isError ? (
          <Alert
            className="mt-4"
            type="error"
            showIcon
            message="无法连接后端"
            description={`${getErrorMessage(health.error)}（请确认 pnpm dev 已启动）`}
            action={
              <Button size="small" onClick={() => void health.refetch()}>
                重试
              </Button>
            }
          />
        ) : null}

        <Paragraph type="secondary" className="!mb-0">
          访问不存在的路径会显示 404 页面。
        </Paragraph>
      </Card>

      <Text type="secondary">
        当前为单用户、本机运行版本；音频与数据库分别保存在 storage/ 和 data/。
      </Text>
    </Space>
  );
}
