import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    let message = 'An unexpected error occurred while loading KlientBoost.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string; path?: string };
      if (parsed && typeof parsed.error === 'string') {
        message = parsed.error.includes('Missing or insufficient permissions')
          ? `Permission error on ${parsed.operationType ?? 'access'} (${parsed.path ?? 'data'}). Please verify your account or reload.`
          : parsed.error;
      }
    } catch {
      if (error.message) message = error.message;
    }
    return { hasError: true, message };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('KlientBoost error boundary:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0B0D12] flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-[#12151D] border border-[#242A38] rounded-2xl p-6 space-y-4">
            <h1 className="text-lg font-bold text-[#F2F4F8]">Unable to continue</h1>
            <p className="text-sm text-[#9AA3B5] leading-relaxed">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] px-5 py-2 text-sm font-bold text-[#071017] bg-[#22A6C9] hover:bg-[#1B8EAD] rounded-xl transition-colors whitespace-nowrap cursor-pointer"
            >
              Reload page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
