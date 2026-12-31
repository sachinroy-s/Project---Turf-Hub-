import { useState } from 'react';
import { MailWarning } from 'lucide-react';
import { authApi } from '../../api/authApi.js';
import { getApiErrorMessage } from '../../api/axiosInstance.js';
import { useAuth } from '../../features/auth/useAuth.js';
import { Button } from '../ui/Button.jsx';

export function EmailVerificationBanner() {
  const { user } = useAuth();
  const [status, setStatus] = useState('idle');
  const [feedback, setFeedback] = useState('');

  if (!user || user.isEmailVerified) return null;

  async function handleResend() {
    setStatus('loading');
    setFeedback('');
    try {
      await authApi.resendVerification();
      setStatus('sent');
      setFeedback('Verification link sent to your email.');
    } catch (err) {
      setStatus('error');
      setFeedback(getApiErrorMessage(err, 'Could not resend verification email.'));
    }
  }

  return (
    <div className="border-b border-amber-200 bg-amber-50">
      <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-2.5 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
        <div className="flex items-center gap-2">
          <MailWarning className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          <span>
            Please verify <strong>{user.email}</strong> before booking a turf slot.
            {feedback && <span className="ml-2 font-medium">({feedback})</span>}
          </span>
        </div>
        <Button
          variant="secondary"
          size="sm"
          loading={status === 'loading'}
          disabled={status === 'sent'}
          onClick={handleResend}
          className="w-fit border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
        >
          {status === 'sent' ? 'Email Sent' : 'Resend Link'}
        </Button>
      </div>
    </div>
  );
}
