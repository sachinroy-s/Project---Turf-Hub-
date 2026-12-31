import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { authApi } from '../../api/authApi.js';
import { getApiErrorMessage, getApiFieldErrors } from '../../api/axiosInstance.js';
import { registerFormSchema } from './authSchemas.js';
import { useAuth } from './useAuth.js';
import { Input } from '../../components/ui/Input.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';

export function RegisterPage() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [serverError, setServerError] = useState('');

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(registerFormSchema),
    defaultValues: { name: '', email: '', phone: '', password: '', confirmPassword: '' },
  });

  async function onSubmit(values) {
    setServerError('');
    try {
      const payload = {
        name: values.name,
        email: values.email,
        password: values.password,
        role: 'customer',
      };
      if (values.phone) payload.phone = values.phone;

      const data = await authApi.register(payload);
      setUser(data.user);
      navigate('/', { replace: true });
    } catch (err) {
      const fieldErrors = getApiFieldErrors(err);
      Object.entries(fieldErrors).forEach(([field, message]) => {
        setError(field, { type: 'server', message });
      });
      setServerError(getApiErrorMessage(err, 'Could not create your account.'));
    }
  }

  return (
    <div className="mx-auto flex min-h-[calc(100vh-10rem)] max-w-md items-center px-4 py-12">
      <div className="w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Create your account</h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Join Arena Reserve to discover and book sports turfs online.
          </p>
        </div>

        {serverError && (
          <Alert variant="error" className="mb-5">
            {serverError}
          </Alert>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <Input
            label="Full name"
            autoComplete="name"
            placeholder="Aarav Sharma"
            error={errors.name?.message}
            {...register('name')}
          />
          <Input
            label="Email address"
            type="email"
            autoComplete="email"
            placeholder="player@example.com"
            error={errors.email?.message}
            {...register('email')}
          />
          <Input
            label="Phone number (optional)"
            type="tel"
            autoComplete="tel"
            placeholder="+919876543210"
            helperText="Include country code for booking updates."
            error={errors.phone?.message}
            {...register('phone')}
          />
          <Input
            label="Password"
            type="password"
            autoComplete="new-password"
            placeholder="At least 8 characters"
            helperText="Must include uppercase, lowercase, and a number."
            error={errors.password?.message}
            {...register('password')}
          />
          <Input
            label="Confirm password"
            type="password"
            autoComplete="new-password"
            placeholder="Re-enter your password"
            error={errors.confirmPassword?.message}
            {...register('confirmPassword')}
          />

          <Button type="submit" className="w-full" size="lg" loading={isSubmitting}>
            Sign up
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-600">
          Already have an account?{' '}
          <Link to="/auth/login" className="font-semibold text-brand-600 hover:text-brand-700">
            Log in
          </Link>
        </p>
      </div>
    </div>
  );
}
