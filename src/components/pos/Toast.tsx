"use client";

export function Toast({
  message,
  offsetClass = "bottom-6",
}: {
  message: string | null;
  offsetClass?: string;
}) {
  if (!message) {
    return null;
  }
  return (
    <div
      role="status"
      aria-live="polite"
      className={`pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4 ${offsetClass}`}
    >
      <p className="rounded-2xl bg-ink px-4 py-3 text-sm font-medium text-white shadow-sm">{message}</p>
    </div>
  );
}
