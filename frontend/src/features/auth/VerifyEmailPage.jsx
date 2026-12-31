import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { authApi } from '../../api/authApi.js';
import { getApiErrorMessage } from '../../api/axiosInstance.js';
import { useAuth } from './useAuth.js';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';

// Deduplicates verification calls per token even across React StrictMode remounts
const verifyPromiseByToken = new Map();

function verifyEmailOnce(token) {
  if (!verifyPromiseByToken.has(token)) {
    verifyPromiseByToken.set(token, authApi.verifyEmail(token));
  }
  return verifyPromiseByToken.get(token);
}

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const { isAuthenticated, refetchUser } = useAuth();
  const authRef = useRef({ isAuthenticated, refetchUser });
  authRef.current = { isAuthenticated, refetchUser };

  const [status, setStatus] = useState(token ? 'loading' : 'missing');
  const [message, setMessage] = useState('');
  const [resendState, setResendState] = useState('idle');

  useEffect(() => {
    if (!token) return;
    let active = true;

    verifyEmailOnce(token)
      .then(async () => {
        if (!active) return;
        setStatus('success');
        setMessage('Your email address has been verified. You can now book turf slots.');
        if (authRef.current.isAuthenticated) {
          await authRef.current.refetchUser();
        }
      })
      .catch((err) => {
        if (!active) return;
        setStatus('error');
        setMessage(getApiErrorMessage(err, 'Invalid or expired verification link.'));
      });

    return () => {
      active = false;
    };
  }, [token]);

  async function handleResend() {
    setResendState('loading');
    try {
      await authApi.resendVerification();
      setResendState('sent');
    } catch {
      setResendState('error');
    }
  }

  return (
    <div className="mx-auto flex min-h-[calc(100vh-10rem)] max-w-md items-center px-4 py-12">
      <div className="w-full rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm sm:p-8">
        {status === 'loading' && (
          <div className="flex flex-col items-center gap-3 py-4">
            <Loader2 className="h-10 w-10 animate-spin text-brand-600" aria-hidden="true" />
            <h1 className="text-xl font-bold text-slate-900">Verifying your email...</h1>
            <p className="text-sm text-slate-600">Please wait a moment.</p>
          </div>
        )}

        {status === 'success' && (
          <div className="flex flex-col items-center gap-3">
            <CheckCircle2 className="h-12 w-12 text-emerald-600" aria-hidden="true" />
            <h1 className="text-2xl font-bold text-slate-900">Email verified</h1>
            <p className="text-sm text-slate-600">{message}</p>
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <Link to="/turfs">
                <Button>Explore Turfs</Button>
              </Link>
              {!isAuthenticated && (
                <Link to="/auth/login">
                  <Button variant="secondary">Log in</Button>
                </Link>
              )}
            </div>
          </div>
        )}

        {(status === 'error' || status === 'missing') && (
          <div className="flex flex-col items-center gap-3">
            <XCircle className="h-12 w-12 text-rose-500" aria-hidden="true" />
            <h1 className="text-2xl font-bold text-slate-900">Verification failed</h1>
            <p className="text-sm text-slate-600">
              {status === 'missing'
                ? 'No verification token was found in this link.'
                : message}
            </p>
            {resendState === 'sent' && (
              <Alert variant="success" className="mt-2 text-left">
                A new verification link has been sent to your email.
              </Alert>
            )}
            {resendState === 'error' && (
              <Alert variant="error" className="mt-2 text-left">
                Could not resend verification email. Please try again later.
              </Alert>
            )}
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              {isAuthenticated && (
                <Button
                  loading={resendState === 'loading'}
                  disabled={resendState === 'sent'}
                  onClick={handleResend}
                >
                  Resend verification link
                </Button>
              )}
              <Link to="/auth/login">
                <Button variant="secondary">Go to Login</Button>
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
