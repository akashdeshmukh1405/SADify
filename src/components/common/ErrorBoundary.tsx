import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  title?: string;
  compact?: boolean;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const msg =
      error instanceof Error
        ? error.message
        : typeof error === 'object' && error !== null && 'message' in error
          ? String((error as { message?: unknown }).message)
          : 'Unexpected rendering error.';
    return { hasError: true, message: msg };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[SADify UI ErrorBoundary]', error, info.componentStack);
  }

  handleRetry = () => {
    this.setState({ hasError: false, message: '' });
    this.props.onReset?.();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.props.compact) {
      return (
        <div
          role="alert"
          className="space-y-2.5 rounded-3xl border border-rose-500/30 bg-bg-elevated p-4 text-text-primary"
        >
          <div className="flex items-center gap-2 text-rose-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <h3 className="text-sm font-bold">{this.props.title ?? 'Section Error'}</h3>
          </div>
          <p className="text-xs text-text-muted">
            {this.state.message || 'Unable to render this section.'}
          </p>
          <button
            type="button"
            onClick={this.handleRetry}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/10 bg-bg-primary px-3 text-xs font-semibold text-text-primary hover:bg-bg-surface"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      );
    }

    return (
      <div className="flex min-h-full items-center justify-center bg-[#0B0D12] p-6 text-text-primary">
        <div
          role="alert"
          className="w-full max-w-md space-y-3 rounded-3xl border border-rose-500/30 bg-bg-elevated p-6 shadow-xl"
        >
          <div className="flex items-center gap-2.5 text-rose-300">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <h2 className="text-base font-bold">{this.props.title ?? 'Something went wrong'}</h2>
          </div>
          <p className="text-xs leading-relaxed text-text-muted">
            {this.state.message || 'An unexpected UI error occurred.'}
          </p>
          <button
            type="button"
            onClick={this.handleRetry}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl bg-accent-primary px-4 text-xs font-semibold text-bg-primary"
          >
            <RefreshCw className="h-4 w-4" />
            Reload View
          </button>
        </div>
      </div>
    );
  }
}
