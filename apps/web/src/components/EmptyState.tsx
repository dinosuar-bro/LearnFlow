import { Empty } from 'antd';
import type { ReactNode } from 'react';

export default function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-4 py-12">
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={
          <div className="space-y-1">
            <div className="text-base font-medium text-slate-700">{title}</div>
            {description ? <div className="text-sm text-slate-500">{description}</div> : null}
          </div>
        }
      />
      {action ?? null}
    </div>
  );
}