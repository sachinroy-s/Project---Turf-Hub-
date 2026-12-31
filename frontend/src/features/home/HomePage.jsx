import { Link } from 'react-router-dom';
import { CalendarCheck2, ShieldCheck, Zap, ArrowRight } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { useAuth } from '../auth/useAuth.js';

export function HomePage() {
  const { isAuthenticated, user } = useAuth();

  return (
    <div>
      {/* Hero */}
      <section className="relative overflow-hidden bg-pitch-900 text-white">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(16,185,129,0.25),transparent_55%)]" />
        <div className="relative mx-auto max-w-7xl px-4 py-20 sm:px-6 sm:py-28 lg:px-8">
          <div className="max-w-2xl">
            <span className="inline-flex items-center rounded-full border border-brand-400/30 bg-brand-500/10 px-3 py-1 text-xs font-semibold text-brand-300">
              Live Slot Availability • Instant Confirmation
            </span>
            <h1 className="mt-6 text-4xl font-extrabold tracking-tight sm:text-5xl lg:text-6xl">
              Reserve your next game in <span className="text-brand-400">seconds</span>.
            </h1>
            <p className="mt-5 text-base leading-relaxed text-slate-300 sm:text-lg">
              Discover verified football turfs, box cricket arenas, and indoor courts near you.
              Pick your time slot, lock it atomically, and pay securely online.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link to="/turfs">
                <Button size="lg" className="w-full sm:w-auto">
                  Explore Turfs
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </Link>
              {isAuthenticated ? (
                <Link to="/my-bookings">
                  <Button
                    variant="secondary"
                    size="lg"
                    className="w-full border-slate-600 bg-pitch-800 text-white hover:bg-pitch-700 sm:w-auto"
                  >
                    Welcome, {user?.name?.split(' ')[0]}
                  </Button>
                </Link>
              ) : (
                <Link to="/auth/register">
                  <Button
                    variant="secondary"
                    size="lg"
                    className="w-full border-slate-600 bg-pitch-800 text-white hover:bg-pitch-700 sm:w-auto"
                  >
                    Create Player Account
                  </Button>
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Value highlights */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="grid gap-6 md:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-4 inline-flex rounded-xl bg-brand-50 p-3 text-brand-600">
              <CalendarCheck2 className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">Real-Time Slot Locks</h2>
            <p className="mt-2 text-sm text-slate-600">
              Every 30-minute tick is reserved atomically so you never face double-booked games.
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-4 inline-flex rounded-xl bg-brand-50 p-3 text-brand-600">
              <ShieldCheck className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">Verified Payments &amp; Refunds</h2>
            <p className="mt-2 text-sm text-slate-600">
              Server-verified Razorpay checkout with automatic reconciliation and transparent refund
              tracking.
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-4 inline-flex rounded-xl bg-brand-50 p-3 text-brand-600">
              <Zap className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">Instant Price Quotes</h2>
            <p className="mt-2 text-sm text-slate-600">
              See exact peak, weekend, and fee breakdowns directly from the server before paying.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
