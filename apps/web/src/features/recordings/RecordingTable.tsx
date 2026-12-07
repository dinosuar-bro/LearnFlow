import { Space, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { Link } from 'react-router-dom';
import type { RecordingDto } from '@learnflow/shared';
import { formatDurationMs, formatFileSize, formatShortDateTime } from '../../lib/format';
import DeleteConfirm from './DeleteConfirm';
import StatusTag from './StatusTag';

const { Text } = Typography;

export default function RecordingTable({
  items,
  loading,
  deletingId,
  onDelete,
}: {
  items: RecordingDto[];
  loading: boolean;
  deletingId: string | null;
  onDelete: (id: string) => Promise<void>;
}) {
  const columns: ColumnsType<RecordingDto> = [
    {
      title: '录音',
      dataIndex: 'title',
      key: 'title',
      width: '42%',
      render: (_value, record) => (
        <div className="flex flex-col gap-0.5">
          <Link to={`/recordings/${record.id}`} className="font-medium">
            {record.title}
          </Link>
          <Text type="secondary" className="text-xs">
            {record.originalFilename} · {formatFileSize(record.fileSizeBytes)}
          </Text>
        </div>
      ),
    },
    {
      title: '时长',
      dataIndex: 'durationMs',
      key: 'duration',
      width: 110,
      render: (value: number) => <Text className="tabular-nums">{formatDurationMs(value)}</Text>,
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 120,
      render: (_value, record) => <StatusTag status={record.status} />,
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 150,
      render: (value: string) => (
        <Text type="secondary" className="tabular-nums">
          {formatShortDateTime(value)}
        </Text>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 130,
      align: 'right',
      render: (_value, record) => (
        <Space size="small">
          <Link to={`/recordings/${record.id}`}>打开</Link>
          <DeleteConfirm
            onConfirm={() => onDelete(record.id)}
            loading={deletingId === record.id}
            disabled={deletingId !== null && deletingId !== record.id}
          />
        </Space>
      ),
    },
  ];

  return (
    <Table<RecordingDto>
      rowKey="id"
      columns={columns}
      dataSource={items}
      loading={loading}
      pagination={false}
      size="middle"
      scroll={{ x: 760 }}
    />
  );
}