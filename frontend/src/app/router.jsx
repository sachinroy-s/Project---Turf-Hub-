import { createBrowserRouter } from 'react-router-dom';
import { PublicLayout } from '../layouts/PublicLayout.jsx';
import { ProtectedRoute } from '../components/guards/ProtectedRoute.jsx';
import { HomePage } from '../features/home/HomePage.jsx';
import { LoginPage } from '../features/auth/LoginPage.jsx';
import { RegisterPage } from '../features/auth/RegisterPage.jsx';
import { VerifyEmailPage } from '../features/auth/VerifyEmailPage.jsx';
import { ForgotPasswordPage } from '../features/auth/ForgotPasswordPage.jsx';
import { ResetPasswordPage } from '../features/auth/ResetPasswordPage.jsx';
import { NotFoundPage } from '../pages/NotFoundPage.jsx';
import {
  MyBookingsPlaceholderPage,
  TurfsPlaceholderPage,
} from '../pages/StepPlaceholders.jsx';

export const router = createBrowserRouter([
  {
    element: <PublicLayout />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/turfs', element: <TurfsPlaceholderPage /> },
      {
        path: '/my-bookings',
        element: (
          <ProtectedRoute>
            <MyBookingsPlaceholderPage />
          </ProtectedRoute>
        ),
      },
      { path: '/auth/login', element: <LoginPage /> },
      { path: '/auth/register', element: <RegisterPage /> },
      { path: '/auth/verify-email', element: <VerifyEmailPage /> },
      { path: '/auth/forgot-password', element: <ForgotPasswordPage /> },
      { path: '/auth/reset-password', element: <ResetPasswordPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
