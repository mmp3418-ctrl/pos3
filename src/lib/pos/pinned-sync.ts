import { isOnline } from "@/lib/offline/connectivity";
import { deadline, isMissingFunction, isMissingTable, observe } from "@/lib/offline/remote";
import { createSyncClient } from "@/lib/supabase/client";
import { callPosRpc } from "@/lib/supabasePosClient";
import {
  hydratePinnedState,
  loadPinnedState,
  mergePinnedState,
  normalizePinnedItems,
  parsePinnedState,
  savePinnedState,
  type PinnedState,
} from "@/lib/pos/pinned-items";

let inflight: Promise<PinnedState> | null = null;

function remoteState(data: unknown): PinnedState | null {
  if (Array.isArray(data)) {
    return parsePinnedState({ items: data, updated_at: "", pending: false });
  }
  if (!data || typeof data !== "object") {
    return null;
  }
  const row = data as { items?: unknown; updated_at?: unknown };
  return parsePinnedState({ items: row.items, updated_at: row.updated_at, pending: false });
}

function unavailable(code: string | undefined, status: number): boolean {
  return code === "PGRST202" || code === "PGRST205" || code === "42P01" || code === "42501" || code === "28000" || status === 401 || status === 403;
}

async function pullRemote(): Promise<PinnedState | null> {
  const client = createSyncClient();
  const response = observe(await callPosRpc(client, "list_pinned_pos_items", undefined, deadline()));
  if (response.error) {
    if (unavailable(response.error.code, response.status) || isMissingFunction(response) || isMissingTable(response)) {
      return null;
    }
    throw new Error(response.error.message ?? "تعذر قراءة المثبتات.");
  }
  return remoteState(response.data);
}

async function pushRemote(state: PinnedState): Promise<PinnedState | null> {
  const client = createSyncClient();
  const items = state.items.map((item) => ({ product_id: item.product_id, sort_order: item.sort_order }));
  let response = observe(
    await callPosRpc(client, "save_pinned_pos_items", { p_items: items, p_updated_at: state.updated_at }, deadline()),
  );
  if (response.error && isMissingFunction(response)) {
    response = observe(await callPosRpc(client, "save_pinned_pos_items", { p_items: items }, deadline()));
  }
  if (response.error) {
    if (unavailable(response.error.code, response.status) || isMissingFunction(response) || isMissingTable(response)) {
      return null;
    }
    throw new Error(response.error.message ?? "تعذر حفظ المثبتات.");
  }
  return remoteState(response.data);
}

async function runSync(): Promise<PinnedState> {
  const local = await hydratePinnedState();
  if (!isOnline()) {
    return local;
  }

  try {
    const remote = await pullRemote();
    if (!remote) {
      return local;
    }

    const merged = mergePinnedState(local, remote);
    if (merged.pending || merged.updated_at > remote.updated_at) {
      const saved = await pushRemote(merged);
      if (!saved) {
        return merged;
      }
      // The server keeps the newer list when another device wrote later.
      const next = { items: normalizePinnedItems(saved.items), updated_at: saved.updated_at, pending: false };
      savePinnedState(next, false);
      return next;
    }

    if (merged.updated_at !== local.updated_at || JSON.stringify(merged.items) !== JSON.stringify(local.items)) {
      savePinnedState({ ...merged, pending: false }, false);
    }
    return loadPinnedState();
  } catch (error) {
    console.warn("pinned items sync skipped", error);
    return loadPinnedState();
  }
}

/** Pulls or pushes pinned product ids. Missing RPCs leave the local list in place. */
export function syncPinnedItems(): Promise<PinnedState> {
  inflight ??= runSync().finally(() => {
    inflight = null;
  });
  return inflight;
}
