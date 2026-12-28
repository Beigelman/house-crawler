import { useEffect } from 'react';
import { matchPath, useLocation } from 'react-router-dom';
import { RequireSession } from '../features/auth/RequireSession';
import { AppLayout } from './AppLayout';
import { navigation } from './navigation';
import { AppRoutes } from './routes';

export function App() {
  const { pathname } = useLocation();
  useEffect(() => {
    const page = matchPath('/login', pathname)
      ? 'Entrar'
      : matchPath('/imoveis/:encodedLink', pathname)
      ? 'Detalhes do imóvel'
      : navigation.find(([path]) => matchPath(path, pathname))?.[1];
    document.title = page ? `${page} · Find My` : 'Find My';
  }, [pathname]);

  return (
    <RequireSession>
      <AppLayout>
        <AppRoutes />
      </AppLayout>
    </RequireSession>
  );
}
