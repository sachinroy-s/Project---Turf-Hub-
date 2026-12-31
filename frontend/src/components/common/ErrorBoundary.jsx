import { Component } from 'react';
import { Button } from '../ui/Button.jsx';

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 text-center">
          <h1 className="text-2xl font-bold text-slate-900">Something went wrong</h1>
          <p className="mt-2 max-w-md text-sm text-slate-600">
            An unexpected error occurred while rendering this page.
          </p>
          <Button className="mt-6" onClick={() => window.location.assign('/')}>
            Back to Home
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}
