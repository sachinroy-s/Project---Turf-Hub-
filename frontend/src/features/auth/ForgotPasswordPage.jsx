import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { authApi } from '../../api/authApi.js';
import { getApiErrorMessage } from '../../api/axiosInstance.js';
import { forgotPasswordFormSchema } from './authSchemas.js';
import { Input } from '../../components/ui/Input.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';

export function ForgotPasswordPage() {
  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState('');

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(forgotPasswordFormSchema),
    defaultValues: { email: '' },
  });

  async function onSubmit(values) {
    setServerError('');
    try {
      await authApi.forgotPassword(values.email);
      setSubmitted(true);
    } catch (err) {
      setServerError(getApiErrorMessage(err, 'Could not process your request.'));
    }
  }

  return (
    <div className="mx-auto flex min-h-[calc(100vh-10rem)] max-w-md items-center px-4 py-12">
      <div className="w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Forgot password?</h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Enter your email address and we&apos;ll send you a link to reset your password.
          </p>
        </div>

        {submitted ? (
          <div className="space-y-4">
            <Alert variant="success" title="Check your inbox">
              If an account exists for that email, a password reset link has been sent.
            </Alert>
            <Link to="/auth/login" className="block">
              <Button variant="secondary" className="w-full">
                Back to Login
              </Button>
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
                label="Email address"
                type="email"
                autoComplete="email"
                placeholder="player@example.com"
                error={errors.email?.message}
                {...register('email')}
              />
              <Button type="submit" className="w-full" size="lg" loading={isSubmitting}>
                Send reset link
              </Button>
            </form>
            <p className="mt-6 text-center text-sm text-slate-600">
              Remembered your password?{' '}
              <Link to="/auth/login" className="font-semibold text-brand-600 hover:text-brand-700">
                Log in
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
