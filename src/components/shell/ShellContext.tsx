"use client";

import { createContext, useContext, type ReactNode } from "react";

import { rangeForPreset, type DatePreset } from "@/lib/dates";
import type { PageKey } from "@/lib/pages";

export type ShellContextValue = {
  page: PageKey;
  search: string;
  setSearch: (value: string) => void;
  preset: DatePreset;
  setPreset: (value: DatePreset) => void;
  customFrom: string;
  customTo: string;
  setCustomFrom: (value: string) => void;
  setCustomTo: (value: string) => void;
  range: { from: string; to: string };
};

const ShellContext = createContext<ShellContextValue | null>(null);

export function ShellProvider({
  value,
  children,
}: {
  value: ShellContextValue;
  children: ReactNode;
}) {
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}

export function useShell(): ShellContextValue {
  const value = useContext(ShellContext);
  if (!value) {
    const today = new Date().toISOString().slice(0, 10);
    return {
      page: "pos",
      search: "",
      setSearch: () => undefined,
      preset: "today",
      setPreset: () => undefined,
      customFrom: today,
      customTo: today,
      setCustomFrom: () => undefined,
      setCustomTo: () => undefined,
      range: rangeForPreset("today", today, today),
    };
  }
  return value;
}
