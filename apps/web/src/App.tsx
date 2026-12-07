import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout, type NavItem } from './components/Layout';
import { useScope } from './hooks/useScope';
import { Chargebacks } from './pages/Chargebacks';
import { Exceptions } from './pages/Exceptions';
import { Payouts } from './pages/Payouts';
import { Sales } from './pages/Sales';
import { Settings } from './pages/Settings';
import { SyncIssues } from './pages/SyncIssues';

const NAV: NavItem[] = [
  { to: '/', label: 'Exceptions', icon: '⚑' },
  { to: '/sales', label: 'Sales', icon: '⇣' },
  { to: '/payouts', label: 'Payouts', icon: '⇄' },
  { to: '/chargebacks', label: 'Chargebacks', icon: '↺' },
  { to: '/device', label: 'Device', icon: '⟳' },
];

export function App() {
  const { code } = useScope();
  return (
    <Layout title="Clearmatch" scope={code} nav={NAV}>
      <Routes>
        <Route path="/" element={<Exceptions />} />
        <Route path="/sales" element={<Sales />} />
        <Route path="/payouts" element={<Payouts />} />
        <Route path="/chargebacks" element={<Chargebacks />} />
        <Route path="/device" element={<><SyncIssues /><Settings /></>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
