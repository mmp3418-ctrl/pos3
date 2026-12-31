"use client";

import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpDown,
  Barcode,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Download,
  Eye,
  EyeOff,
  PackageOpen,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Tags,
  TriangleAlert,
  Upload,
  type LucideIcon,
} from "lucide-react";

import { ALLOW_PRODUCT_DELETE, ALLOW_REPORTS_EXPORT } from "@/config/productionFlags";
import { BarcodeLabelsModal } from "@/components/products/BarcodeLabelsModal";
import { CategoriesModal } from "@/components/products/CategoriesModal";
import { ProductFormModal } from "@/components/products/ProductFormModal";
import { StockAdjustmentModal } from "@/components/products/StockAdjustmentModal";
import { PinToggle } from "@/components/pos/PinToggle";
import { Icon } from "@/components/ui/Icon";
import { loadProductsModule, setProductActive } from "@/lib/data/inventory";
import { formatCurrency, normalizeBarcodeInput } from "@/lib/format";
import { getCurrencyScale, minorToDecimalString } from "@/lib/money";
import { catalogToCsv } from "@/lib/products/csv";
import { importCatalogFile } from "@/lib/products/import-catalog";
import { openAddProduct, openBarcodePreview } from "@/lib/products/add-product-ui";
import type { CatalogCategory, CatalogProduct, CatalogStore } from "@/lib/products/types";
import { formatQty, milliToQtyString, qtyToMilli } from "@/lib/qty";
import { createClient } from "@/lib/supabase/client";
import { usePinnedItems } from "@/lib/pos/use-pinned-items";
import { useAppSync, useDomainSync } from "@/providers/AppSyncProvider";
import type { UserRole } from "@/types/database";

const PAGE_SIZE = 20;

// The page header owns the slot so its add button stays available while data loads.
const subscribeNever = () => () => {};
const readToolbarSlot = () => document.getElementById("products-toolbar");

function RowAction({
  icon,
  label,
  name,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  name: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={`${label}: ${name}`}
      className="btn-icon size-10 min-h-10"
    >
      <Icon icon={icon} size="sm" />
    </button>
  );
}

type ProductsWorkspaceProps = {
  role: UserRole;
  userId: string;
  store: CatalogStore;
  categories: CatalogCategory[];
  products: CatalogProduct[];
  initialSearch?: string;
  initialLowStockOnly?: boolean;
};

export function ProductsWorkspace({
  role,
  userId,
  store,
  categories,
  products,
  initialSearch = "",
  initialLowStockOnly = false,
}: ProductsWorkspaceProps) {
  const { storeSettings, profile } = useAppSync();
  const pinned = usePinnedItems();
  const isAdmin = (profile.role || role) === "admin";
  const liveStore = useMemo(
    () => ({
      ...store,
      store_name: storeSettings.store_name,
      logo_url: storeSettings.logo_url,
      currency_code: storeSettings.currency_code,
      locale: storeSettings.locale,
    }),
    [store, storeSettings],
  );
  const [liveCategories, setLiveCategories] = useState(categories);
  const [liveProducts, setLiveProducts] = useState(products);
  const [search, setSearch] = useState(initialSearch);
  const [categoryId, setCategoryId] = useState("all");
  const [lowStockOnly, setLowStockOnly] = useState(initialLowStockOnly);
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">(
    initialLowStockOnly ? "active" : "all",
  );
  const [page, setPage] = useState(1);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [labelProductIds, setLabelProductIds] = useState<string[]>([]);
  const [formProduct, setFormProduct] = useState<CatalogProduct | null | undefined>(
    undefined,
  );
  const [adjustProduct, setAdjustProduct] = useState<CatalogProduct | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [importPending, setImportPending] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const toolbarSlot = useSyncExternalStore(subscribeNever, readToolbarSlot, () => null);
  const lowStockMilli = qtyToMilli(storeSettings.low_stock_threshold);

  const categoryNameById = useMemo(() => {
    return Object.fromEntries(liveCategories.map((category) => [category.id, category.name]));
  }, [liveCategories]);

  const filtered = useMemo(() => {
    const query = search.trim();
    const normalizedQuery = normalizeBarcodeInput(query);

    return liveProducts.filter((product) => {
      if (categoryId !== "all" && product.category_id !== categoryId) {
        return false;
      }

      if (lowStockOnly && product.stock_qty_milli > lowStockMilli) {
        return false;
      }

      if (statusFilter === "active" && !product.is_active) {
        return false;
      }

      if (statusFilter === "inactive" && product.is_active) {
        return false;
      }

      if (!query) {
        return true;
      }

      const nameMatch = product.name.toLowerCase().includes(query.toLowerCase());
      const barcodeMatch = product.barcode
        ? normalizeBarcodeInput(product.barcode).includes(normalizedQuery)
        : false;
      const skuMatch = product.sku ? normalizeBarcodeInput(product.sku).includes(normalizedQuery) : false;
      return nameMatch || barcodeMatch || skuMatch;
    });
  }, [categoryId, liveProducts, lowStockMilli, lowStockOnly, search, statusFilter]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageItems = filtered.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  const refresh = useCallback(async () => {
    try {
      const catalog = await loadProductsModule(createClient(), role);
      setLiveCategories(catalog.categories);
      setLiveProducts(catalog.products);
    } catch {
      setActionError("تعذر تحديث قائمة الأصناف.");
    }
  }, [role]);

  useDomainSync(["products", "categories", "settings"], refresh);

  async function toggleActive(product: CatalogProduct) {
    if (!isAdmin || !ALLOW_PRODUCT_DELETE) {
      return;
    }

    setActionError(null);
    const { error } = await setProductActive(
      createClient(),
      product.id,
      !product.is_active,
    );

    if (error) {
      setActionError(error);
      return;
    }

    await refresh();
  }

  function downloadCatalog() {
    if (!ALLOW_REPORTS_EXPORT) {
      return;
    }
    const scale = getCurrencyScale(liveStore.currency_code, liveStore.locale);
    const csv = catalogToCsv(
      liveProducts.map((product) => ({
        name: product.name,
        price: minorToDecimalString(product.sale_price_minor, scale),
        wholesale_price: minorToDecimalString(product.wholesale_price_minor, scale),
        barcode: product.barcode ?? "",
        stock_qty: milliToQtyString(product.stock_qty_milli),
      })),
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "catalog.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function handleImport(file: File | undefined) {
    if (!file || importPending || !isAdmin) {
      return;
    }

    setImportPending(true);
    setActionError(null);
    setImportMessage(null);

    try {
      const result = await importCatalogFile(file, {
        userId,
        currency: liveStore.currency_code,
        locale: liveStore.locale,
        barcodePrefix: storeSettings.barcode_prefix,
        defaultMinStock: String(storeSettings.low_stock_threshold),
      });
      await refresh();
      setImportMessage(
        result.errors.length === 0
          ? `تم استيراد ${result.created} صنف.`
          : `تم استيراد ${result.created} صنف. ${result.errors.slice(0, 4).join(" ")}`,
      );
      if (result.created === 0 && result.errors.length > 0) {
        setActionError(result.errors[0] ?? "تعذر استيراد الملف.");
      }
    } catch (error: unknown) {
      setActionError(error instanceof Error ? error.message : "تعذر قراءة ملف الاستيراد.");
    } finally {
      setImportPending(false);
    }
  }

  const hasFilters = Boolean(search.trim()) || categoryId !== "all" || lowStockOnly || statusFilter !== "all";
  const money = (minor: number) =>
    formatCurrency(minor, liveStore.currency_code, liveStore.locale);

  function resetFilters() {
    setSearch("");
    setCategoryId("all");
    setLowStockOnly(false);
    setStatusFilter("all");
    setPage(1);
  }

  function previewLabel(product: CatalogProduct) {
    if (!product.barcode) {
      setActionError("لا يوجد باركود لهذا الصنف.");
      return;
    }
    openBarcodePreview({
      id: product.id,
      name: product.name,
      barcode: product.barcode,
      salePriceMinor: product.sale_price_minor,
    });
  }

  const toolbar = (
    <>
      {isAdmin ? (
        <>
          <button type="button" onClick={() => setCategoriesOpen(true)} className="btn-secondary">
            <Icon icon={Tags} />
            التصنيفات
          </button>
          <button
            type="button"
            disabled={importPending}
            onClick={() => importInputRef.current?.click()}
            className="btn-secondary"
          >
            <Icon icon={Upload} />
            {importPending ? "جارٍ الاستيراد..." : "استيراد"}
          </button>
          <input
            ref={importInputRef}
            type="file"
            tabIndex={-1}
            aria-label="ملف الاستيراد"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            onChange={(event) => {
              void handleImport(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </>
      ) : null}
      {ALLOW_REPORTS_EXPORT ? (
        <button type="button" onClick={downloadCatalog} className="btn-secondary">
          <Icon icon={Download} />
          تصدير
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => {
          setLabelProductIds([]);
          setLabelsOpen(true);
        }}
        className="btn-secondary"
      >
        <Icon icon={Printer} />
        طباعة الملصقات
      </button>
    </>
  );

  return (
    <div className="products-workspace space-y-4">
      {toolbarSlot ? createPortal(toolbar, toolbarSlot) : null}

      {pinned.notice ? (
        <p role="status" className="text-sm font-medium text-zinc-900">
          {pinned.notice}
        </p>
      ) : null}
      {actionError ? (
        <p role="alert" className="flex items-start gap-2 text-sm font-medium text-zinc-900">
          <Icon icon={CircleAlert} size="sm" className="mt-0.5" />
          {actionError}
        </p>
      ) : null}
      {importMessage ? (
        <p role="status" className="text-sm text-zinc-600">
          {importMessage}
        </p>
      ) : null}

      <section className="app-panel" aria-label="قائمة الأصناف">
        <div className="flex flex-wrap items-center gap-3 border-b border-zinc-200/80 p-4 sm:px-6">
          <div className="relative min-w-56 flex-1">
            <Icon icon={Search} size="sm" className="field-icon" />
            <input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              aria-label="بحث بالاسم أو الباركود"
              placeholder="ابحث بالاسم أو الباركود"
              className="app-field ps-10"
            />
          </div>
          <select
            value={categoryId}
            onChange={(event) => {
              setCategoryId(event.target.value);
              setPage(1);
            }}
            aria-label="التصنيف"
            className="app-field min-w-36 flex-1 sm:w-44 sm:flex-none"
          >
            <option value="all">كل التصنيفات</option>
            {liveCategories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
          {isAdmin ? (
            <select
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value as "all" | "active" | "inactive");
                setPage(1);
              }}
              aria-label="الحالة"
              className="app-field min-w-32 flex-1 sm:w-36 sm:flex-none"
            >
              <option value="all">كل الحالات</option>
              <option value="active">نشط</option>
              <option value="inactive">غير نشط</option>
            </select>
          ) : null}
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 px-1 text-sm text-zinc-700 sm:ms-2">
            <input
              type="checkbox"
              role="switch"
              className="app-switch"
              checked={lowStockOnly}
              onChange={(event) => {
                setLowStockOnly(event.target.checked);
                setPage(1);
              }}
            />
            منخفض المخزون
          </label>
        </div>

        {pageItems.length === 0 ? (
          <div className="flex flex-col items-center gap-4 px-6 py-20 text-center">
            <Icon icon={PackageOpen} className="text-zinc-400" />
            <div>
              <h2 className="text-base font-semibold text-zinc-900">
                {hasFilters ? "لا توجد نتائج" : "لا توجد أصناف بعد"}
              </h2>
              <p className="mt-1 text-sm text-zinc-500">
                {hasFilters
                  ? "جرّب كلمة بحث أخرى أو امسح عوامل التصفية."
                  : "أضف أول صنف ليظهر في المخزون ونقطة البيع."}
              </p>
            </div>
            {hasFilters ? (
              <button type="button" onClick={resetFilters} className="btn-secondary">
                <Icon icon={RotateCcw} />
                مسح التصفية
              </button>
            ) : (
              <button type="button" onClick={() => openAddProduct()} className="btn-secondary">
                <Icon icon={Plus} />
                إضافة المنتجات
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="table-scroll">
              <table className="min-w-full text-sm text-zinc-900">
                <thead>
                  <tr>
                    <th className="py-3 text-start">الصنف</th>
                    <th className="py-3 text-start">الباركود</th>
                    <th className="py-3 text-start">التصنيف</th>
                    {isAdmin ? <th className="py-3 text-end">التكلفة</th> : null}
                    <th className="py-3 text-end">سعر البيع</th>
                    <th className="py-3 text-end">سعر الجملة</th>
                    <th className="py-3 text-end">المخزون</th>
                    <th className="py-3 text-start">الحالة</th>
                    <th className="py-3 text-end">
                      <span className="sr-only">إجراءات</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((product) => {
                    const lowStock = product.stock_qty_milli <= lowStockMilli;

                    return (
                      <tr key={product.id} className="border-t border-zinc-200/80">
                        <td className="min-w-40 py-2.5 font-medium">{product.name}</td>
                        <td dir="ltr" className="py-2.5 text-zinc-500 tabular-nums font-medium">
                          {product.barcode ?? "—"}
                        </td>
                        <td className="py-2.5 text-zinc-500">
                          {product.category_id
                            ? (categoryNameById[product.category_id] ?? "—")
                            : "—"}
                        </td>
                        {isAdmin ? (
                          <td className="py-2.5 text-end text-zinc-500 tabular-nums font-medium">
                            {money(product.cost_price_minor)}
                          </td>
                        ) : null}
                        <td className="py-2.5 text-end tabular-nums font-medium">
                          {money(product.sale_price_minor)}
                        </td>
                        <td className="py-2.5 text-end text-zinc-500 tabular-nums font-medium">
                          {money(product.wholesale_price_minor)}
                        </td>
                        <td className="py-2.5 text-end">
                          <span
                            className="inline-flex items-center gap-1.5 tabular-nums font-medium"
                            title={lowStock ? "مخزون منخفض" : undefined}
                          >
                            {lowStock ? (
                              <>
                                <Icon icon={TriangleAlert} size="sm" className="text-zinc-500" />
                                <span className="sr-only">مخزون منخفض</span>
                              </>
                            ) : null}
                            {formatQty(product.stock_qty_milli)}
                          </span>
                        </td>
                        <td className="py-2.5 whitespace-nowrap text-zinc-500">
                          {product.is_active ? "نشط" : "غير نشط"}
                        </td>
                        <td className="py-2.5">
                          <div className="-me-2.5 flex justify-end">
                            {isAdmin ? (
                              <>
                                <RowAction icon={Pencil} label="تعديل" name={product.name} onClick={() => setFormProduct(product)} />
                                <RowAction icon={ArrowUpDown} label="تسوية المخزون" name={product.name} onClick={() => setAdjustProduct(product)} />
                              </>
                            ) : null}
                            <PinToggle
                              pinned={pinned.pinnedIds.has(product.id)}
                              name={product.name}
                              onToggle={() => pinned.toggle(product.id)}
                            />
                            <RowAction icon={Barcode} label="ملصق" name={product.name} onClick={() => previewLabel(product)} />
                            {isAdmin && ALLOW_PRODUCT_DELETE ? (
                              <RowAction
                                icon={product.is_active ? EyeOff : Eye}
                                label={product.is_active ? "إيقاف" : "تفعيل"}
                                name={product.name}
                                onClick={() => void toggleActive(product)}
                              />
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200/80 px-4 py-3 sm:px-6">
              <p className="text-sm text-zinc-500 tabular-nums font-medium">
                {filtered.length} صنف · صفحة {currentPage} من {pageCount}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((value) => Math.max(1, value - 1))}
                  className="btn-secondary btn-row"
                >
                  <Icon icon={ChevronRight} size="sm" className="ltr:-scale-x-100" />
                  السابق
                </button>
                <button
                  type="button"
                  disabled={currentPage >= pageCount}
                  onClick={() => setPage((value) => value + 1)}
                  className="btn-secondary btn-row"
                >
                  التالي
                  <Icon icon={ChevronLeft} size="sm" className="ltr:-scale-x-100" />
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      {isAdmin ? (
        <>
          <CategoriesModal
            open={categoriesOpen}
            categories={liveCategories}
            onClose={() => setCategoriesOpen(false)}
            onChanged={refresh}
          />
          <ProductFormModal
            key={formProduct === undefined ? "closed" : (formProduct?.id ?? "new")}
            open={formProduct !== undefined}
            store={liveStore}
            categories={liveCategories}
            product={formProduct ?? null}
            userId={userId}
            barcodePrefix={storeSettings.barcode_prefix}
            defaultMinStock={String(storeSettings.low_stock_threshold)}
            onClose={() => setFormProduct(undefined)}
            onSaved={refresh}
          />
          <StockAdjustmentModal
            key={adjustProduct?.id ?? "adjust"}
            open={Boolean(adjustProduct)}
            product={adjustProduct}
            onClose={() => setAdjustProduct(null)}
            onSaved={refresh}
          />
        </>
      ) : null}

      <BarcodeLabelsModal
        key={labelProductIds.join("-") || "all-labels"}
        open={labelsOpen}
        store={liveStore}
        products={liveProducts}
        initialSelectedIds={labelProductIds}
        onClose={() => setLabelsOpen(false)}
      />
    </div>
  );
}
