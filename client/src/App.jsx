import { Navigate, Route, Routes } from 'react-router-dom';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import Layout from './components/Layout.jsx';
import AuthPage from './pages/AuthPage.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Settings from './pages/Settings.jsx';
import Campaigns from './pages/Campaigns.jsx';
import ContentCalendar from './pages/ContentCalendar.jsx';
import BulkUpload from './pages/BulkUpload.jsx';
import Integrations from './pages/Integrations.jsx';
import PublishCenter from './pages/PublishCenter.jsx';
import PublishingHistory from './pages/PublishingHistory.jsx';

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<AuthPage mode="login" />} />
      <Route path="/register" element={<AuthPage mode="register" />} />
      <Route element={<ProtectedRoute />}>
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="campaigns" element={<Campaigns />} />
          <Route path="bulk-upload" element={<BulkUpload />} />
          <Route path="calendar" element={<ContentCalendar />} />
          <Route path="publish" element={<PublishCenter />} />
          <Route path="history" element={<PublishingHistory />} />
          <Route path="integrations" element={<Integrations />} />
          <Route path="settings" element={<Settings />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
