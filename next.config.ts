import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants";

import { INSTANCE_VAR, hasInstanceId, resolveSupabaseEnv } from "./src/lib/env";

const supabaseEnv = resolveSupabaseEnv(process.env);

const nextConfig: NextConfig = {
  env: supabaseEnv.vars,
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default function config(phase: string): NextConfig {
  if (supabaseEnv.missing.length > 0 && (phase === PHASE_PRODUCTION_BUILD || phase === PHASE_DEVELOPMENT_SERVER)) {
    console.warn(
      `Missing ${supabaseEnv.missing.join(" and ")}. Sign-in stays disabled until NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY are set in .env.local or the hosting environment and the app is rebuilt.`,
    );
  }
  if (!hasInstanceId(process.env) && (phase === PHASE_PRODUCTION_BUILD || phase === PHASE_DEVELOPMENT_SERVER)) {
    console.warn(`Missing ${INSTANCE_VAR}. Browser storage is namespaced by the Supabase project alone.`);
  }
  return nextConfig;
}
