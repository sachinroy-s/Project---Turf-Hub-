import { CalendarDays, MapPin } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../components/common/EmptyState.jsx';
import { Button } from '../components/ui/Button.jsx';

export function TurfsPlaceholderPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
      <EmptyState
        icon={MapPin}
        title="Turf discovery is coming in Step 2"
        description="Search, filters, and turf details will be wired directly to the live /api/v1/turfs endpoints in the next step."
        action={
          <Link to="/">
            <Button variant="secondary">Back to Home</Button>
          </Link>
        }
      />
    </div>
  );
}

export function MyBookingsPlaceholderPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
      <EmptyState
        icon={CalendarDays}
        title="Your bookings dashboard is coming in Step 5"
        description="You are signed in! Booking history, cancellations, and refund tracking will be added after checkout."
        action={
          <Link to="/">
            <Button variant="secondary">Back to Home</Button>
          </Link>
        }
      />
    </div>
  );
}
