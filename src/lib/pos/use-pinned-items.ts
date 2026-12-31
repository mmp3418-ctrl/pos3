"use client";

import { useCallback, useEffect, useState } from "react";

import { subscribeConnectivity } from "@/lib/offline/connectivity";
import {
  PINNED_EVENT,
  hydratePinnedState,
  isPinned,
  loadPinnedState,
  movePinned,
  pinProduct,
  savePinnedState,
  unpinProduct,
  type PinnedState,
} from "@/lib/pos/pinned-items";
import { syncPinnedItems } from "@/lib/pos/pinned-sync";

export function usePinnedItems() {
  const [state, setState] = useState<PinnedState>(loadPinnedState);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setState(loadPinnedState());
  }, []);

  useEffect(() => {
    void hydratePinnedState().then(setState);
    void syncPinnedItems().then(setState);
    const onChange = () => refresh();
    window.addEventListener(PINNED_EVENT, onChange);
    const stop = subscribeConnectivity(() => {
      void syncPinnedItems().then(setState);
    });
    return () => {
      window.removeEventListener(PINNED_EVENT, onChange);
      stop();
    };
  }, [refresh]);

  const commit = useCallback((next: PinnedState) => {
    if (!savePinnedState(next, true)) {
      setNotice("تعذر حفظ المثبتات على هذا الجهاز.");
      return false;
    }
    setState(next);
    void syncPinnedItems().then(setState);
    return true;
  }, []);

  const toggle = useCallback(
    (productId: string) => {
      if (isPinned(state, productId)) {
        setNotice(null);
        commit(unpinProduct(state, productId));
        return;
      }
      const result = pinProduct(state, productId);
      setNotice(result.notice);
      if (!result.notice) {
        commit(result.state);
      }
    },
    [commit, state],
  );

  const move = useCallback(
    (productId: string, direction: -1 | 1) => {
      commit(movePinned(state, productId, direction));
    },
    [commit, state],
  );

  return {
    items: state.items,
    pinnedIds: new Set(state.items.map((item) => item.product_id)),
    notice,
    clearNotice: () => setNotice(null),
    toggle,
    move,
    pending: state.pending,
  };
}
