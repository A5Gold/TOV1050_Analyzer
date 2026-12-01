import { useEffect, useState, type ComponentType } from 'react';
import { Alert, Button, LinearProgress, Stack, Typography } from '@mui/material';
import MainLayout, { ViewType } from './components/Layout/MainLayout';
import AboutView from './views/AboutView';

type SidebarView = Exclude<ViewType, 'about'>;
const loaders: Record<SidebarView, () => Promise<{ default: ComponentType }>> = {
  generator: () => import('./views/ExceptionGeneratorView'),
  compare: () => import('./views/HistoryCompareView'),
  'version-difference': () => import('./views/VersionDifferenceView'),
  database: () => import('./views/DatabaseRecordView'),
  wear: () => import('./views/WearCalculatorView'),
  calculation: () => import('./views/CalculationView'),
  trend: () => import('./views/TrendAnalyzerView'),
  metadata: () => import('./views/MetadataEditorView'),
};

function App() {
  const [currentView, setCurrentView] = useState<ViewType>('about');
  const [wearOpened, setWearOpened] = useState(false);
  const [views, setViews] = useState<Partial<Record<SidebarView, ComponentType>>>({});
  const [bootError, setBootError] = useState(false);
  const [bootAttempt, setBootAttempt] = useState(0);
  const sidebarReady = Object.keys(views).length === Object.keys(loaders).length;

  useEffect(() => {
    let timeout: number | undefined;
    let active = true;
    const start = window.requestAnimationFrame(() => {
      timeout = window.setTimeout(async () => {
        try {
          const views = await Promise.all(Object.entries(loaders).map(async ([id, load]) => [id, (await load()).default] as const));
          if (active) setViews(Object.fromEntries(views));
        } catch {
          if (active) setBootError(true);
        }
      }, 0);
    });
    return () => {
      active = false;
      window.cancelAnimationFrame(start);
      if (timeout !== undefined) window.clearTimeout(timeout);
    };
  }, [bootAttempt]);

  const changeView = (view: ViewType) => {
    if (view !== 'about' && !sidebarReady) return;
    if (view === 'wear') setWearOpened(true);
    setCurrentView(view);
  };

  const ActiveView = currentView === 'about' ? AboutView : currentView === 'wear' ? null : views[currentView];
  const WearCalculatorView = views.wear;

  return (
    <MainLayout activeView={currentView} onViewChange={changeView} sidebarReady={sidebarReady}>
      {!sidebarReady && (bootError
        ? <Alert severity="error" sx={{ mb: 2 }} action={<Button onClick={() => { setBootError(false); setBootAttempt(attempt => attempt + 1); }}>重試</Button>}>無法載入側欄模組。</Alert>
        : <Stack role="status" spacing={1} sx={{ mb: 2 }}><Typography variant="body2">正在載入側欄模組…</Typography><LinearProgress aria-label="側欄模組載入進度" /></Stack>)}
      {ActiveView && <ActiveView />}
      {wearOpened && WearCalculatorView && <div hidden={currentView !== 'wear'}><WearCalculatorView /></div>}
    </MainLayout>
  );
}

export default App;
