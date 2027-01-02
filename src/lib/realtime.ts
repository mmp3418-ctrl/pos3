import { createCafeClient } from "@/lib/supabase";

export function subscribeTable(table: string, onChange: () => void): () => void {
  const client = createCafeClient();
  if (!client) {
    return () => undefined;
  }
  const channel = client
    .channel(`${table}_live_${crypto.randomUUID()}`)
    .on("postgres_changes", { event: "*", schema: "public", table }, onChange)
    .subscribe();
  return () => {
    void client.removeChannel(channel);
  };
}

export function subscribeEvent(name: string, onChange: () => void): () => void {
  if (typeof window === "undefined") {
    return () => undefined;
  }
  window.addEventListener(name, onChange);
  return () => window.removeEventListener(name, onChange);
}

export function emitEvent(name: string): void {
  if (typeof window === "undefined") {
    return;
  }
  window.dispatchEvent(new Event(name));
}
