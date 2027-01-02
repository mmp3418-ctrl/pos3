import type { SupabaseClient } from "@supabase/supabase-js";

import { SCHEMA_DETACHED } from "@/config/productionFlags";
import type { Database } from "@/types/database";

const DETACHED_ERROR = {
  code: "P0001",
  message: "طبقة البيانات مفصولة عن القاعدة.",
  details: null,
} as const;

type QueryResult = {
  data: unknown;
  error: { code?: string; message?: string; details?: string | null } | null;
  status: number;
  statusText: string;
  count: number | null;
};

function listResult(): QueryResult {
  return { data: [], error: null, status: 200, statusText: "OK", count: 0 };
}

function emptyRow(): QueryResult {
  return { data: null, error: null, status: 200, statusText: "OK", count: 0 };
}

function rpcResult(): QueryResult {
  return { data: null, error: { ...DETACHED_ERROR }, status: 400, statusText: "Bad Request", count: null };
}

function createBuilder(kind: "list" | "row" | "rpc"): PromiseLike<QueryResult> {
  const result = () => (kind === "rpc" ? rpcResult() : kind === "row" ? emptyRow() : listResult());
  const builder: PromiseLike<QueryResult> = {
    then(onFulfilled, onRejected) {
      return Promise.resolve(result()).then(onFulfilled, onRejected);
    },
  };
  const proxy = new Proxy(builder, {
    get(target, prop, receiver) {
      if (prop === "then" || prop === "catch" || prop === "finally") {
        return Reflect.get(target, prop, receiver);
      }
      if (prop === "maybeSingle" || prop === "single") {
        return () => createBuilder("row");
      }
      return (..._args: unknown[]) => proxy;
    },
  });
  return proxy;
}

function createChannel() {
  const channel = {
    on() {
      return channel;
    },
    subscribe(callback?: (status: string) => void) {
      callback?.("CLOSED");
      return channel;
    },
    unsubscribe() {
      return Promise.resolve("ok");
    },
    send() {
      return Promise.resolve("ok");
    },
    track() {
      return Promise.resolve("ok");
    },
    untrack() {
      return Promise.resolve("ok");
    },
  };
  return channel;
}

function createStorage() {
  return {
    from() {
      return {
        list: async () => ({ data: [], error: null }),
        upload: async () => ({ data: null, error: { message: DETACHED_ERROR.message } }),
        update: async () => ({ data: null, error: { message: DETACHED_ERROR.message } }),
        remove: async () => ({ data: null, error: { message: DETACHED_ERROR.message } }),
        createSignedUrl: async () => ({ data: null, error: { message: DETACHED_ERROR.message } }),
        getPublicUrl: () => ({ data: { publicUrl: "" } }),
      };
    },
  };
}

/** Unit tests keep a live client so fetch mocks still exercise RPC/table contracts. */
export function isSchemaDetached(): boolean {
  if (!SCHEMA_DETACHED) {
    return false;
  }
  if (process.env.npm_lifecycle_event === "test" || process.env.POS_SCHEMA_ATTACHED === "1") {
    return false;
  }
  return true;
}

export function canUsePosLocalCache(): boolean {
  return !isSchemaDetached();
}

export const DETACHED_PROFILE = {
  id: "disconnected",
  username: "محلي",
  full_name: "وضع غير متصل",
  role: "admin" as const,
  is_active: true,
};

/** A client that never touches tables, RPCs, storage, or Realtime. */
export function createDisconnectedClient(): SupabaseClient<Database> {
  const client = {
    from: () => createBuilder("list"),
    rpc: () => createBuilder("rpc"),
    channel: () => createChannel(),
    removeChannel: async () => "ok",
    getChannels: () => [],
    storage: createStorage(),
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      getUser: async () => ({ data: { user: null }, error: null }),
      signOut: async () => ({ error: null }),
    },
  };
  return client as unknown as SupabaseClient<Database>;
}
