import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
}

interface State {
  hasError: boolean;
  message: string;
}

export class FirebaseErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'Community data temporarily unavailable.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Community sync error:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="community-error-box" role="alert">
          <p className="community-error-box__title">
            {this.props.fallbackTitle || 'Community hub could not load'}
          </p>
          <p className="community-error-box__desc">
            The 3D campus map continues working offline. You can retry loading live community reports.
          </p>
          <button
            type="button"
            className="m3-btn m3-btn--tonal m3-btn--sm"
            onClick={() => this.setState({ hasError: false, message: '' })}
          >
            Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
