import { Segmented } from 'antd';

export type TodoFilterValue = 'all' | 'pending' | 'completed';

const FILTER_OPTIONS: Array<{ label: string; value: TodoFilterValue }> = [
  { label: '全部', value: 'all' },
  { label: '待完成', value: 'pending' },
  { label: '已完成', value: 'completed' },
];

export default function TodoFilter({
  value,
  onChange,
}: {
  value: TodoFilterValue;
  onChange: (value: TodoFilterValue) => void;
}) {
  return (
    <Segmented
      value={value}
      onChange={(next) => onChange(next as TodoFilterValue)}
      options={FILTER_OPTIONS}
      aria-label="按状态筛选待办"
    />
  );
}