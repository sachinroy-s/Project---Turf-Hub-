import { Link } from 'react-router-dom';

export function Footer() {
  return (
    <footer className="border-t border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-8 text-sm text-slate-600 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
        <div>
          <p className="font-semibold text-slate-900">Arena Reserve</p>
          <p className="text-xs text-slate-500">
            Instant sports turf discovery &amp; online slot reservations.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-5 text-xs font-medium">
          <Link to="/" className="hover:text-brand-600">
            Home
          </Link>
          <Link to="/turfs" className="hover:text-brand-600">
            Explore Turfs
          </Link>
          <Link to="/auth/login" className="hover:text-brand-600">
            Sign in
          </Link>
        </div>
      </div>
    </footer>
  );
}
