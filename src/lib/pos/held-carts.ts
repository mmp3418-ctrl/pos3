import { idbGet, idbSet, IDB_KEYS } from "@/lib/cache/idb";
import { instanceScoped } from "@/lib/instance";
import { readOfflineHeldCarts } from "@/lib/offline-db";
import type { CartItem, HeldCart } from "@/lib/pos/types";
import { canUsePosLocalCache } from "@/lib/supabase/disconnected";
import type { PaymentMethod } from "@/types/database";

const STORAGE_KEY = instanceScoped("manzuma.pos.held-carts.v1");
export const HELD_CARTS_EVENT = "manzuma.pos.held-carts.changed";
const PAYMENT_METHODS: PaymentMethod[] = [
  "cash",
  "card",
  "transfer",
  "credit",
  "mixed",
];

function isPaymentMethod(value: unknown): value is PaymentMethod {
  return typeof value === "string" && PAYMENT_METHODS.includes(value as PaymentMethod);
}

function isCartItem(value: unknown): value is CartItem {
  if (!value || typeof value !== "object") {
    return false;
  }

  const item = value as CartItem;
  return (
    typeof item.product_id === "string" &&
    typeof item.name === "string" &&
    (item.barcode === null || typeof item.barcode === "string") &&
    Number.isInteger(item.unit_price_minor) &&
    Number.isInteger(item.qty) &&
    item.qty > 0
  );
}

export function isHeldCart(value: unknown): value is HeldCart {
  if (!value || typeof value !== "object") {
    return false;
  }

  const cart = value as HeldCart;
  return (
    typeof cart.id === "string" &&
    typeof cart.held_at === "string" &&
    Array.isArray(cart.items) &&
    cart.items.length > 0 &&
    cart.items.every(isCartItem) &&
    typeof cart.discount_input === "string" &&
    (cart.customer_id === null || typeof cart.customer_id === "string") &&
    isPaymentMethod(cart.payment_method) &&
    typeof cart.paid_input === "string"
  );
}

export function loadHeldCarts(): HeldCart[] {
  if (typeof window === "undefined") {
    return [];
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter(isHeldCart);
  } catch {
    return [];
  }
}

export function saveHeldCarts(carts: HeldCart[]): boolean {
  if (typeof window === "undefined" || !canUsePosLocalCache()) {
    return false;
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(carts));
    void idbSet(IDB_KEYS.heldCarts, carts);
    window.dispatchEvent(new Event(HELD_CARTS_EVENT));
    return true;
  } catch {
    return false;
  }
}

export async function hydrateHeldCarts(): Promise<HeldCart[]> {
  const local = loadHeldCarts();
  if (local.length > 0) {
    void idbSet(IDB_KEYS.heldCarts, local);
    return local;
  }

  const stored =
    (await idbGet<unknown>(IDB_KEYS.heldCarts)) ?? (await readOfflineHeldCarts<unknown>());
  if (!Array.isArray(stored)) {
    return [];
  }

  const carts = stored.filter(isHeldCart);
  if (carts.length > 0) {
    saveHeldCarts(carts);
  }
  return carts;
}
