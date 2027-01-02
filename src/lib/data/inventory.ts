import type { AppDb } from "@/lib/data/db";
import { afterSuccessfulMutation } from "@/lib/data/mutate";
import { submitOperation } from "@/lib/offline/engine";
import type { CatalogCategory } from "@/lib/products/types";
import type { Operation } from "@/lib/offline/operations";
import { readerFor } from "@/lib/offline/reader";
import { loadProductsModule as readProductsModule } from "@/lib/products/catalog";
import { getProductErrorMessage } from "@/lib/products/errors";
import { normalizeBarcodeInput } from "@/lib/utils";
import type { AdjustStockArgs, UserRole } from "@/types/database";
import { callPosRpc } from "@/lib/supabasePosClient";
import type { SupabaseClient } from "@supabase/supabase-js";

export async function loadProductsModule(db: AppDb, role: UserRole) {
  return readProductsModule(await readerFor(db, ["categories", "products"]), role);
}

async function queued(build: (id: string) => Operation): Promise<{ error: string | null } | null> {
  const result = await submitOperation(build);
  return result && { error: result.error };
}

export type ProductWritePayload = {
  name: string;
  category_id: string | null;
  barcode: string | null;
  sku?: string | null;
  cost_price: string;
  sale_price: string;
  min_stock_alert: string;
  is_active: boolean;
  wholesale_price?: string;
  allow_backorder?: boolean;
  stock_qty?: string;
};

export async function saveProduct(
  db: AppDb,
  input: {
    productId: string | null;
    userId: string;
    payload: ProductWritePayload;
    openingStock?: string;
    /** Reused across retries of the same new product. */
    clientId?: string;
  },
): Promise<{ error: string | null; productId?: string }> {
  const code = (value: string | null | undefined) => normalizeBarcodeInput(value ?? "") || null;
  const barcode = code(input.payload.barcode);
  const writePayload = {
    ...input.payload,
    name: input.payload.name.trim(),
    barcode,
    category_id: input.payload.category_id || null,
    ...(input.payload.sku === undefined ? {} : { sku: code(input.payload.sku) }),
  };
  const local = await submitOperation(
    (id) =>
      input.productId
        ? { kind: "product_update", payload: { id: input.productId, fields: { ...writePayload } } }
        : { kind: "product_create", payload: { id, fields: { ...writePayload }, opening_stock: input.openingStock ?? "0" } },
    { id: input.productId ? undefined : input.clientId, standalone: !input.productId },
  );
  if (local) {
    return local.item ? { error: null, productId: input.productId ?? local.item.id } : { error: local.error };
  }

  if (writePayload.sku !== undefined) {
    const probe = await db.from("products").select("sku").limit(1);
    if (probe.error) {
      delete (writePayload as ProductWritePayload).sku;
    }
  }

  if (barcode) {
    let duplicateQuery = db.from("products").select("id").eq("barcode", barcode);
    if (input.productId) {
      duplicateQuery = duplicateQuery.neq("id", input.productId);
    }

    const duplicate = await duplicateQuery.maybeSingle();
    if (duplicate.error && duplicate.error.code !== "PGRST116") {
      return { error: "تعذر التحقق من تكرار الباركود." };
    }
    if (duplicate.data?.id) {
      return { error: "هذا الباركود مستخدم لصنف آخر." };
    }
  }

  async function persistUpdate() {
    const first = await db.from("products").update(writePayload).eq("id", input.productId as string);
    if (first.error && writePayload.allow_backorder !== undefined) {
      if (first.error.message.includes("allow_backorder")) {
        const withoutBackorder = { ...writePayload };
        delete withoutBackorder.allow_backorder;
        return persistUpdateWithWholesaleFallback(withoutBackorder);
      }
    }

    if (
      first.error &&
      writePayload.wholesale_price &&
      first.error.message.includes("wholesale_price")
    ) {
      const withoutWholesale = { ...writePayload };
      delete withoutWholesale.wholesale_price;
      return db.from("products").update(withoutWholesale).eq("id", input.productId as string);
    }
    return first;
  }

  async function persistUpdateWithWholesaleFallback(
    payload: typeof writePayload,
  ) {
    const retry = await db.from("products").update(payload).eq("id", input.productId as string);
    if (
      retry.error &&
      payload.wholesale_price &&
      retry.error.message.includes("wholesale_price")
    ) {
      const withoutWholesale = { ...payload };
      delete withoutWholesale.wholesale_price;
      return db.from("products").update(withoutWholesale).eq("id", input.productId as string);
    }
    return retry;
  }

  if (input.productId) {
    const { error } = await persistUpdate();

    if (error) {
      return { error: getProductErrorMessage(error, "تعذر حفظ الصنف.") };
    }

    await afterSuccessfulMutation("save_product");
    return { error: null, productId: input.productId };
  }

  let insertResult = await db
    .from("products")
    .insert({
      ...writePayload,
      stock_qty: input.openingStock ?? "0",
    })
    .select("id")
    .single();

  if (insertResult.error && insertResult.error.message.includes("allow_backorder")) {
    const withoutBackorder = { ...writePayload };
    delete withoutBackorder.allow_backorder;
    insertResult = await db
      .from("products")
      .insert({
        ...withoutBackorder,
        stock_qty: input.openingStock ?? "0",
      })
      .select("id")
      .single();
  }

  if (
    insertResult.error &&
    writePayload.wholesale_price &&
    insertResult.error.message.includes("wholesale_price")
  ) {
    const withoutWholesale = { ...writePayload };
    delete withoutWholesale.wholesale_price;
    delete withoutWholesale.allow_backorder;
    insertResult = await db
      .from("products")
      .insert({
        ...withoutWholesale,
        stock_qty: input.openingStock ?? "0",
      })
      .select("id")
      .single();
  }

  const { data, error } = insertResult;

  if (error || !data) {
    return { error: getProductErrorMessage(error, "تعذر إنشاء الصنف.") };
  }

  if (input.openingStock && Number(input.openingStock) > 0) {
    const { error: movementError } = await db.from("stock_movements").insert({
      product_id: data.id,
      movement_type: "adjustment",
      qty: input.openingStock,
      qty_before: "0",
      qty_after: input.openingStock,
      notes: "رصيد افتتاحي عند إنشاء الصنف",
      created_by: input.userId,
    });

    if (movementError) {
      await afterSuccessfulMutation("save_product");
      return {
        error: "تم إنشاء الصنف، لكن تعذر تسجيل حركة المخزون الافتتاحية.",
        productId: data.id,
      };
    }
  }

  await afterSuccessfulMutation("save_product");
  return { error: null, productId: data.id };
}

export async function setProductActive(
  db: AppDb,
  productId: string,
  isActive: boolean,
): Promise<{ error: string | null }> {
  const local = await queued(() => ({ kind: "product_update", payload: { id: productId, fields: { is_active: isActive } } }));
  if (local) {
    return local;
  }
  const { error } = await db
    .from("products")
    .update({ is_active: isActive })
    .eq("id", productId);

  if (error) {
    return { error: getProductErrorMessage(error, "تعذر تغيير حالة الصنف.") };
  }

  await afterSuccessfulMutation("save_product");
  return { error: null };
}

export async function adjustStock(
  db: AppDb,
  args: AdjustStockArgs,
): Promise<{ error: string | null }> {
  const local = await queued(() => ({
    kind: "stock_adjust",
    payload: { product_id: args.p_product_id, qty: String(args.p_qty_delta), type: args.p_movement_type, notes: args.p_notes },
  }));
  if (local) {
    return local;
  }
  const { error } = await callPosRpc(db as unknown as SupabaseClient, "adjust_stock", args as unknown as Record<string, unknown>);

  if (error) {
    return { error: getProductErrorMessage(error, "تعذر تعديل المخزون.") };
  }

  await afterSuccessfulMutation("adjust_stock");
  return { error: null };
}

export async function loadActiveCategories(db: AppDb): Promise<CatalogCategory[]> {
  const { data, error } = await (await readerFor(db, ["categories"])).from("categories").select("*").order("name").limit(500);
  if (error) {
    console.warn("categories unavailable", error.code);
    return [];
  }
  return (data ?? []).filter((row) => row.is_active !== false).map((row) => ({ id: row.id, name: row.name, is_active: true }));
}

export async function createCategory(
  db: AppDb,
  name: string,
): Promise<{ error: string | null }> {
  const local = await queued((id) => ({ kind: "category_create", payload: { id, name } }));
  if (local) {
    return local;
  }
  const { error } = await db.from("categories").insert({ name, is_active: true });

  if (error) {
    return { error: getProductErrorMessage(error, "تعذر إنشاء التصنيف.") };
  }

  await afterSuccessfulMutation("save_category");
  return { error: null };
}

export async function renameCategory(
  db: AppDb,
  categoryId: string,
  name: string,
): Promise<{ error: string | null }> {
  const local = await queued(() => ({ kind: "category_rename", payload: { id: categoryId, name } }));
  if (local) {
    return local;
  }
  const { error } = await db.from("categories").update({ name }).eq("id", categoryId);

  if (error) {
    return { error: getProductErrorMessage(error, "تعذر تعديل التصنيف.") };
  }

  await afterSuccessfulMutation("save_category");
  return { error: null };
}

export async function deleteCategory(
  db: AppDb,
  categoryId: string,
): Promise<{ error: string | null }> {
  const local = await queued(() => ({ kind: "category_delete", payload: { id: categoryId } }));
  if (local) {
    return local;
  }
  const { error } = await db.from("categories").delete().eq("id", categoryId);

  if (error) {
    return { error: getProductErrorMessage(error, "تعذر حذف التصنيف.") };
  }

  await afterSuccessfulMutation("save_category");
  return { error: null };
}

export async function loadProductsForRole(db: AppDb, role: UserRole) {
  return loadProductsModule(db, role);
}
