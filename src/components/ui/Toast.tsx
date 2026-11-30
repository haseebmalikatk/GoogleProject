import { AlertTriangle, RotateCw, X } from 'lucide-react';
import type { ApiErrorCode } from '../../../shared/contracts';

export interface ToastMessage {
  id: number;
  code: ApiErrorCode;
  message: string;
  retryable?: boolean;
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
  onRetry?: () => void;
}

export function Toast({ toast, onDismiss, onRetry }: ToastProps) {
  if (!toast) return null;

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="fixed top-[68px] right-4 left-4 sm:left-auto sm:w-[420px] z-50 rounded-lg bg-[#161214] border border-[#EF4444]/50 p-3.5 text-[#F1F3F5]"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle
          className="w-4 h-4 text-[#F87171] shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs font-medium text-[#FCA5A5] tracking-tight">
              {toast.code}
            </span>
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss error"
              className="p-1 -mr-1 -mt-1 rounded text-[#949BA6] hover:text-[#F1F3F5] hover:bg-[#241B1E] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
          <p className="mt-1 text-[13px] leading-relaxed text-[#E2E6EC]">
            {toast.message}
          </p>
          {toast.retryable && onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-[#93C5FD] hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded"
            >
              <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry request
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
