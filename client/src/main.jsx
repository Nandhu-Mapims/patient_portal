import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth.jsx';
import { LangProvider } from './i18n.jsx';
import './textSize.jsx'; // applies the saved text size before the first render
import Layout from './components/Layout.jsx';
import { ErrorState, Loading } from './components/ui.jsx';
import Login from './pages/Login.jsx';
import Home from './pages/Home.jsx';
import Visits from './pages/Visits.jsx';
import Reports from './pages/Reports.jsx';
import Medicines from './pages/Medicines.jsx';
import Bills from './pages/Bills.jsx';
import Profile from './pages/Profile.jsx';
import HealthCheckup from './pages/HealthCheckup.jsx';
import Feedback from './pages/Feedback.jsx';
import Appointments from './pages/Appointments.jsx';
import Insurance from './pages/Insurance.jsx';
import Records from './pages/Records.jsx';
import More from './pages/More.jsx';
import Privacy from './pages/Privacy.jsx';
import AIInsights from './pages/AIInsights.jsx';
import Timeline from './pages/Timeline.jsx';
import '@fontsource-variable/inter';

// The IT monitor and the admin page have their own sign-in and nothing to do with the patient app; each is
// loaded only when opened. The address works in any letter case (/Admin, /MONITOR).
const Monitor = lazy(() => import('./pages/Monitor.jsx'));
const Admin = lazy(() => import('./pages/Admin.jsx'));
const STAFF_PAGES = { monitor: Monitor, admin: Admin };
const StaffPage = STAFF_PAGES[/^\/(monitor|admin)\/?$/i.exec(window.location.pathname)?.[1]?.toLowerCase()];
import './styles.css';

function AppRoutes() {
  const { user, checkError, checkSession } = useAuth();
  if (checkError) return <main className="boot-error"><ErrorState error={checkError} onRetry={checkSession} /></main>;
  if (user === undefined) return <Loading label="Starting…" />;
  if (!user) return <Login />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="appointments" element={<Appointments />} />
        <Route path="insurance" element={<Insurance />} />
        <Route path="records" element={<Records />} />
        <Route path="timeline" element={<Timeline />} />
        <Route path="visits" element={<Visits />} />
        <Route path="reports" element={<Reports />} />
        <Route path="medicines" element={<Medicines />} />
        <Route path="bills" element={<Bills />} />
        <Route path="profile" element={<Profile />} />
        <Route path="health-checkup" element={<HealthCheckup />} />
        <Route path="ai-insights" element={<AIInsights />} />
        <Route path="feedback" element={<Feedback />} />
        <Route path="payments" element={<Navigate to="/bills" replace />} />
        <Route path="more" element={<More />} />
        <Route path="privacy" element={<Privacy />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById('root')).render(
  StaffPage ? (
    <StrictMode>
      <Suspense fallback={<Loading label="Loading…" />}>
        <StaffPage />
      </Suspense>
    </StrictMode>
  ) : (
  <StrictMode>
    <LangProvider>
      <AuthProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </AuthProvider>
    </LangProvider>
  </StrictMode>
  ),
);
