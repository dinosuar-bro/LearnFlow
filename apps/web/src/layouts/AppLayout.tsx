import { Layout } from 'antd';
import { Link, Outlet } from 'react-router-dom';
import MockModeBanner from '../components/MockModeBanner';
import ModelSettingsButton from '../features/settings/ModelSettingsButton';
import { ModelSettingsProvider } from '../hooks/ModelSettingsContext';

const { Header, Content, Footer } = Layout;

export default function AppLayout() {
  return (
    <ModelSettingsProvider>
      <Layout className="min-h-screen">
        <Header className="!flex !items-center !justify-between">
          <Link to="/" className="no-underline">
            <span className="text-lg font-semibold text-slate-900">LearnFlow</span>
          </Link>
          <div className="flex items-center gap-4">
            <span className="hidden text-sm text-slate-500 sm:inline">课堂录音学习助手</span>
            <ModelSettingsButton />
          </div>
        </Header>

        <Content className="mx-auto w-full max-w-5xl px-6 py-8">
          <MockModeBanner />
          <Outlet />
        </Content>

        <Footer className="!py-4 text-center text-xs text-slate-500">
          LearnFlow · 本机单用户 MVP
        </Footer>
      </Layout>
    </ModelSettingsProvider>
  );
}