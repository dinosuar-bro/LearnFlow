import { createBrowserRouter } from 'react-router-dom';
import AppLayout from './layouts/AppLayout';
import NotFoundPage from './pages/NotFoundPage';
import RecordingDetailPage from './pages/RecordingDetailPage';
import RecordingListPage from './pages/RecordingListPage';

export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <RecordingListPage /> },
      { path: 'recordings/:id', element: <RecordingDetailPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);