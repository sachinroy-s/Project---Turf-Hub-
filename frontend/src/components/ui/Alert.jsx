import { AlertCircle, CheckCircle2, Info, TriangleAlert } from 'lucide-react';

const STYLES = {
  error: {
    wrap: 'border-rose-200 bg-rose-50 text-rose-800',
    Icon: AlertCircle,
  },
  success: {
    wrap: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    Icon: CheckCircle2,
  },
  warning: {
    wrap: 'border-amber-200 bg-amber-50 text-amber-800',
    Icon: TriangleAlert,
  },
  info: {
    wrap: 'border-sky-200 bg-sky-50 text-sky-800',
    Icon: Info,
  },
};

export function Alert({ variant = 'info', title, children, className = '' }) {
  const { wrap, Icon } = STYLES[variant] || STYLES.info;
  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      className={`flex gap-3 rounded-lg border p-3.5 text-sm ${wrap} ${className}`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        <div className={title ? 'mt-0.5' : ''}>{children}</div>
      </div>
    </div>
  );
}
