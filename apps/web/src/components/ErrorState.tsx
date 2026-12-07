import { Button, Result } from 'antd';

export default function ErrorState({
  title = '加载失败',
  description,
  onRetry,
  actionLabel = '重试',
}: {
  title?: string;
  description: string;
  onRetry?: () => void;
  actionLabel?: string;
}) {
  return (
    <Result
      status="error"
      title={title}
      subTitle={description}
      extra={
        onRetry ? (
          <Button type="primary" onClick={onRetry}>
            {actionLabel}
          </Button>
        ) : null
      }
    />
  );
}