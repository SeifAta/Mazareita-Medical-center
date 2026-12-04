import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

export type ToastType = 'success' | 'info' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  type: ToastType;
  title: string;
  description?: string;
}

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

const TOAST_STYLES: Record<
  ToastType,
  { border: string; iconColor: string; bg: string }
> = {
  success: {
    border: 'border-[#0D9488]/30',
    iconColor: 'text-[#0D9488]',
    bg: 'bg-white',
  },
  info: {
    border: 'border-[#0B1F3A]/15',
    iconColor: 'text-[#0B1F3A]',
    bg: 'bg-white',
  },
  warning: {
    border: 'border-[#D97706]/35',
    iconColor: 'text-[#D97706]',
    bg: 'bg-white',
  },
  error: {
    border: 'border-[#DC2626]/35',
    iconColor: 'text-[#DC2626]',
    bg: 'bg-white',
  },
};

function ToastIcon({ type, className }: { type: ToastType; className: string }) {
  if (type === 'success') return <CheckCircle2 className={className} />;
  if (type === 'warning') return <AlertTriangle className={className} />;
  if (type === 'error') return <XCircle className={className} />;
  return <Info className={className} />;
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  return (
    <div
      aria-live="polite"
      className="no-print pointer-events-none fixed bottom-5 end-5 z-50 flex w-full max-w-sm flex-col gap-2.5 px-4 sm:px-0"
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const style = TOAST_STYLES[toast.type];
          return (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.98 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className={`pointer-events-auto flex items-start gap-3 rounded-xl border ${style.border} ${style.bg} p-3.5 shadow-lg shadow-[#0B1F3A]/8`}
              role="status"
            >
              <ToastIcon type={toast.type} className={`mt-0.5 h-4 w-4 shrink-0 ${style.iconColor}`} />
              <div className="min-w-0 flex-1 text-xs">
                <p className="font-semibold text-[#0B1F3A]" dir="auto">
                  {toast.title}
                </p>
                {toast.description && (
                  <p className="mt-0.5 leading-relaxed text-[#0B1F3A]/70" dir="auto">
                    {toast.description}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                aria-label="Dismiss notification"
                className="rounded-md p-1 text-[#0B1F3A]/45 transition-colors hover:bg-slate-100 hover:text-[#0B1F3A] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
