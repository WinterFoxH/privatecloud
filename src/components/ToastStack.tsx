import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  tone: 'success' | 'error' | 'info';
  message: string;
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast-item tone-${toast.tone}`}>
          {toast.tone === 'success' && <CheckCircle2 size={16} aria-hidden="true" />}
          {toast.tone === 'error' && <AlertCircle size={16} aria-hidden="true" />}
          {toast.tone === 'info' && <Info size={16} aria-hidden="true" />}
          <span>{toast.message}</span>
          <button
            type="button"
            className="toast-close"
            onClick={() => onDismiss(toast.id)}
            aria-label="Zamknij powiadomienie"
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
