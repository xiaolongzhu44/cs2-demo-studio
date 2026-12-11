import React from 'react';
import { CheckCircle2, AlertCircle, Info, AlertTriangle, X } from 'lucide-react';
import type { ToastItem } from '../types';

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-[340px] max-w-[calc(100vw-2rem)] pointer-events-none">
      {toasts.map((t) => {
        const styles =
          t.type === 'success'
            ? 'border-emerald-500/45 bg-[#121722]/95 text-emerald-100'
            : t.type === 'error'
              ? 'border-red-500/50 bg-[#121722]/95 text-red-100'
              : t.type === 'warning'
                ? 'border-amber-500/50 bg-[#121722]/95 text-amber-100'
                : 'border-sky-500/45 bg-[#121722]/95 text-sky-100';

        const Icon =
          t.type === 'success'
            ? CheckCircle2
            : t.type === 'error'
              ? AlertCircle
              : t.type === 'warning'
                ? AlertTriangle
                : Info;

        const iconColor =
          t.type === 'success'
            ? 'text-emerald-400'
            : t.type === 'error'
              ? 'text-red-400'
              : t.type === 'warning'
                ? 'text-amber-400'
                : 'text-sky-400';

        return (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2.5 p-3 rounded-xl border shadow-2xl backdrop-blur-md ${styles}`}
          >
            <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconColor}`} />
            <div className="flex-1 min-w-0">
              <div className="text-xs font-bold leading-snug">{t.title}</div>
              {t.description && (
                <div className="text-[11px] text-slate-400 mt-0.5 break-all leading-relaxed">
                  {t.description}
                </div>
              )}
            </div>
            <button
              onClick={() => onDismiss(t.id)}
              className="text-slate-500 hover:text-slate-200 p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
