import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { authApi } from '../../api/authApi.js';
import { getApiErrorMessage } from '../../api/axiosInstance.js';
import { resetPasswordFormSchema } from './authSchemas.js';
import { Input } from '../../components/ui/Input.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [done, setDone] = useState(false);
  const [serverError, setServerError] = useState('');
  const submittingRef = useRef(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(resetPasswordFormSchema),
    defaultValues: { password: '', confirmPassword: '' },
  });

  async function onSubmit(values) {
    // Synchronous guard prevents rapid double-clicks from submitting the token twice
    if (submittingRef.current || done) return;
    submittingRef.current = true;
    setServerError('');
    try {
      await authApi.resetPassword({ token, password: values.password });
      setDone(true);
    } catch (err) {
      setServerError(getApiErrorMessage(err, 'Invalid or expired reset token.'));
    } finally {
      submittingRef.current = false;
    }
  }

  return (
    <div className="mx-auto flex min-h-[calc(100vh-10rem)] max-w-md items-center px-4 py-12">
      <div className="w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Set a new password</h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Choose a strong password to secure your account.
          </p>
        </div>

        {!token ? (
          <div className="space-y-4">
            <Alert variant="error" title="Missing reset token">
              This password reset link is incomplete or invalid. Please request a new one.
            </Alert>
            <Link to="/auth/forgot-password" className="block">
              <Button className="w-full">Request new link</Button>
            </Link>
          </div>
        ) : done ? (
          <div className="space-y-4">
            <Alert variant="success" title="Password updated">
              Your password has been reset and existing sessions were signed out.
            </Alert>
            <Link to="/auth/login" className="block">
              <Button className="w-full">Log in with new password</Button>
            </Link>
          </div>
        ) : (
          <>
            {serverError && (
              <Alert variant="error" className="mb-5">
                {serverError}
              </Alert>
            )}
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
              <Input
                label="New password"
                type="password"
                autoComplete="new-password"
                placeholder="At least 8 characters"
                helperText="Must include uppercase, lowercase, and a number."
                error={errors.password?.message}
                {...register('password')}
              />
              <Input
                label="Confirm new password"
                type="password"
                autoComplete="new-password"
                placeholder="Re-enter your new password"
                error={errors.confirmPassword?.message}
                {...register('confirmPassword')}
              />
              <Button type="submit" className="w-full" size="lg" loading={isSubmitting}>
                Reset password
              </Button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
