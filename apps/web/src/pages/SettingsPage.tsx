import { useEffect, useRef } from 'react';
import { Card, Typography } from 'antd';
import { useNavigate } from 'react-router-dom';
import { useModelSettingsLauncher } from '../hooks/model-settings-context';

const { Paragraph, Title } = Typography;

/**
 * `/settings` 深层入口：进入即打开配置弹窗，关闭后回到录音列表。
 * 弹窗是唯一配置界面，这个页面只是让直接访问 /settings 的人也能直达。
 */
export default function SettingsPage() {
  const navigate = useNavigate();
  const launcher = useModelSettingsLauncher();
  const opened = useRef(false);

  useEffect(() => {
    if (!launcher) {
      return;
    }
    if (!opened.current) {
      opened.current = true;
      launcher.open();
      return;
    }
    // 弹窗被关闭（用户点了关闭或遮罩）后离开本页，避免停在一个空页面上。
    if (!launcher.isOpen) {
      navigate('/', { replace: true });
    }
  }, [launcher, navigate]);

  return (
    <Card className="shadow-sm">
      <Title level={3} className="!mb-2">
        模型 API 配置
      </Title>
      <Paragraph type="secondary" className="!mb-0">
        正在打开配置窗口；关闭后会自动返回录音列表。也可以随时点击页头右上角的「模型配置」。
      </Paragraph>
    </Card>
  );
}