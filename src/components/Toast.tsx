interface ToastProps {
  message: string | null;
}

export function Toast({ message }: ToastProps) {
  if (!message) {
    return null;
  }

  return (
    <div
      id="toast"
      role="status"
      aria-live="polite"
      className="fixed bottom-24 left-1/2 z-50 max-w-[90vw] -translate-x-1/2 truncate rounded-xl border border-white/15 bg-slate-900/95 px-4 py-2.5 text-sm font-medium text-slate-50 shadow-xl backdrop-blur-md transition-opacity duration-200"
    >
      {message}
    </div>
  );
}
