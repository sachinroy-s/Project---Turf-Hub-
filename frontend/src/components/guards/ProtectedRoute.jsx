import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../features/auth/useAuth.js';
import { PageLoader } from '../ui/Spinner.jsx';

export function ProtectedRoute({ children }) {
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <PageLoader label="Checking session..." />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/auth/login" state={{ from: location.pathname + location.search }} replace />;
  }

  return children;
}
