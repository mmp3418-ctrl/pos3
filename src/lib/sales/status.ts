import type { DocumentStatus } from "@/types/database";

import type { SaleListStatusFilter } from "./types";

export function getSaleDisplayStatus(
  status: DocumentStatus,
): Exclude<SaleListStatusFilter, "all"> {
  if (status === "refunded") {
    return "refunded";
  }

  if (status === "partial_refund") {
    return "partial_refund";
  }

  return "completed";
}

export function getSaleStatusLabel(status: DocumentStatus): string {
  const display = getSaleDisplayStatus(status);

  if (display === "refunded") {
    return "مرتجع بالكامل";
  }

  if (display === "partial_refund") {
    return "مرتجع جزئي";
  }

  if (status === "void") {
    return "ملغاة";
  }

  return "مكتملة";
}

export function matchesStatusFilter(
  status: DocumentStatus,
  filter: SaleListStatusFilter,
): boolean {
  if (filter === "all") {
    return status !== "draft" && status !== "void";
  }

  return getSaleDisplayStatus(status) === filter && status !== "void" && status !== "draft";
}
