import { Card, Typography } from 'antd';

const { Paragraph, Title } = Typography;

export default function App() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <Card className="w-full max-w-xl">
        <Title level={2}>LearnFlow 工程底座已就绪</Title>
        <Paragraph>
          P0 已完成决策、分支与构建门禁。P1 将接入布局、路由、健康检查与数据库迁移。
        </Paragraph>
        <Paragraph type="secondary" className="!mb-0">
          当前页面仅用于验证 Vite、Ant Design、TailwindCSS 与 React Query 的构建链路。
        </Paragraph>
      </Card>
    </main>
  );
}
