export function isNetworkCheckoutFailure(message: string | null | undefined): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }

  const text = (message ?? "").toLowerCase();
  if (!text) {
    return false;
  }

  return (
    text.includes("failed to fetch") ||
    text.includes("networkerror") ||
    text.includes("network request failed") ||
    text.includes("fetch failed") ||
    text.includes("offline") ||
    text.includes("timeout") ||
    text.includes("temporar") ||
    text.includes("econnreset") ||
    text.includes("enotfound")
  );
}
