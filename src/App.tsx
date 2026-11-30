import { Component, lazy, Suspense, type ErrorInfo, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ValuationProvider } from './context/ValuationContext';
import { AppShell } from './components/AppShell';

const HomePage = lazy(() => import('./pages/HomePage').then((m) => ({ default: m.HomePage })));
const SandboxPage = lazy(() => import('./pages/SandboxPage').then((m) => ({ default: m.SandboxPage })));
const ComparePage = lazy(() => import('./pages/ComparePage').then((m) => ({ default: m.ComparePage })));
const MethodologyPage = lazy(() =>
  import('./pages/MethodologyPage').then((m) => ({ default: m.MethodologyPage }))
);

function isChunkLoadError(error: Error): boolean {
  const signature = `${error.name} ${error.message}`;
  return /ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i.test(
    signature
  );
}

type ErrorBoundaryProps = {
  children: ReactNode;
  resetKey: string;
};

type ErrorBoundaryState = {
  error: Error | null;
};

class RouteErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[VALU.SH] Route boundary caught error:', error, info.componentStack);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleRetry = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }

    const chunkFailure = isChunkLoadError(error);
    return (
      <div className="error-boundary" role="alert">
        <div className="eyebrow">
          <span>WORKSPACE RECOVERY</span>
          <span>{chunkFailure ? 'CHUNK LOAD FAILURE' : 'RUNTIME ERROR'}</span>
        </div>
        <h2 className="display-title">
          {chunkFailure ? 'Workspace update available' : 'Unable to render this view'}
        </h2>
        <p className="error-banner">
          {chunkFailure
            ? 'A newer deployment replaced the requested route bundle. Reload the application to fetch the latest build.'
            : error.message || 'An unexpected rendering error occurred on this route.'}
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="pill-button is-primary" onClick={this.handleReload}>
            RELOAD WORKSPACE
          </button>
          {!chunkFailure && (
            <button type="button" className="pill-button" onClick={this.handleRetry}>
              RETRY VIEW
            </button>
          )}
        </div>
      </div>
    );
  }
}

function WorkspaceRoutes() {
  const location = useLocation();
  return (
    <RouteErrorBoundary resetKey={`${location.pathname}${location.search}`}>
      <Suspense
        fallback={
          <div className="route-loading" role="status" aria-live="polite">
            LOADING WORKSPACE...
          </div>
        }
      >
        <div className="workspace-route" key={location.pathname}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/sandbox" element={<SandboxPage />} />
            <Route path="/compare" element={<ComparePage />} />
            <Route path="/methodology" element={<MethodologyPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </Suspense>
    </RouteErrorBoundary>
  );
}

export function App() {
  const basename = import.meta.env.BASE_URL === '/'
    ? undefined
    : import.meta.env.BASE_URL.replace(/\/$/, '');

  return (
    <ValuationProvider>
      <BrowserRouter basename={basename}>
        <AppShell>
          <WorkspaceRoutes />
        </AppShell>
      </BrowserRouter>
    </ValuationProvider>
  );
}
