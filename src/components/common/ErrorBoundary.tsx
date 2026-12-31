import React from 'react';
import { api } from '../../services/tauri';

/** Shows a way back instead of a blank window when the interface crashes. */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { api.logUiError(`${error.name}: ${error.message}`); }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-studio-bg text-center">
        <h1 className="text-lg font-semibold text-studio-strong">Something went wrong</h1>
        <p className="max-w-sm text-xs text-studio-muted">Your saved notes and chats are safe. If this keeps happening, please report it from Settings → System.</p>
        <button onClick={() => window.location.reload()} className="rounded-lg bg-studio-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90">Reload</button>
      </div>
    );
  }
}
