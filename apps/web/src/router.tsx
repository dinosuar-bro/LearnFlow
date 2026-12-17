import { createBrowserRouter } from 'react-router-dom';
import AppLayout from './layouts/AppLayout';
import NotFoundPage from './pages/NotFoundPage';
import RecordingDetailPage from './pages/RecordingDetailPage';
import RecordingListPage from './pages/RecordingListPage';
import SettingsPage from './pages/SettingsPage';

export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <RecordingListPage /> },
      { path: 'recordings/:id', element: <RecordingDetailPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);