import { Layout } from 'antd';
import { Link, Outlet } from 'react-router-dom';

const { Header, Content, Footer } = Layout;

export default function AppLayout() {
  return (
    <Layout className="min-h-screen">
      <Header className="!flex !items-center !justify-between">
        <Link to="/" className="no-underline">
          <span className="text-lg font-semibold text-slate-900">LearnFlow</span>
        </Link>
        <span className="text-sm text-slate-500">课堂录音学习助手</span>
      </Header>

      <Content className="mx-auto w-full max-w-5xl px-6 py-8">
        <Outlet />
      </Content>

      <Footer className="!py-4 text-center text-xs text-slate-500">
        LearnFlow · 本机单用户 MVP
      </Footer>
    </Layout>
  );
}
