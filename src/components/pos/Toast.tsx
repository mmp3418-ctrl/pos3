"use client";

export function Toast({ message }: { message: string | null }) {
  if (!message) {
    return null;
  }
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4"
    >
      <p className="rounded-2xl bg-ink px-4 py-3 text-sm font-medium text-white shadow-sm">{message}</p>
    </div>
  );
}
