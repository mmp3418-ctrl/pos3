import type { DocCell, DocRow, PrintDocument, PrintFormat } from "@/lib/print/documents";
import type { StoreSnapshot } from "@/lib/print/store-snapshot";
import { cn } from "@/lib/utils";

function Rows({ rows, className }: { rows: DocRow[]; className?: string }) {
  if (rows.length === 0) {
    return null;
  }
  return (
    <dl className={cn("doc-rows", className)}>
      {rows.map((row) => (
        <div key={row.label} className={row.total ? "doc-total" : undefined}>
          <dt>{row.label}</dt>
          <dd className="tabular-nums">{row.ltr ? <bdi dir="ltr">{row.value}</bdi> : row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Cell({ cell }: { cell: DocCell }) {
  if (typeof cell === "string") {
    return cell;
  }
  return (
    <>
      {cell.ltr ? <bdi dir="ltr">{cell.text}</bdi> : cell.text}
      {cell.code ? (
        <span className="doc-code" dir="ltr">
          {cell.code}
        </span>
      ) : null}
    </>
  );
}

export function PrintDocumentView({
  doc,
  snapshot,
  format,
  copy = false,
}: {
  doc: PrintDocument;
  snapshot: StoreSnapshot;
  format: PrintFormat;
  copy?: boolean;
}) {
  const a4 = format === "a4";
  const header = (a4 ? snapshot.invoice_header : null) || snapshot.receipt_header;
  const footer = a4 ? snapshot.invoice_footer : (snapshot.receipt_footer ?? snapshot.invoice_footer);
  const identity: DocRow[] = [
    { label: "رقم المستند", value: doc.number, ltr: true },
    { label: "التاريخ", value: doc.issuedAt },
  ];

  return (
    <article
      dir="rtl"
      aria-label={copy ? undefined : doc.title}
      aria-hidden={copy || undefined}
      className={cn("print-doc print-paper", a4 ? "large-invoice" : "thermal-receipt", copy && "print-copy")}
    >
      <div className="doc-body">
        <div className="doc-header">
          <div className="doc-brand">
            {snapshot.logo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={snapshot.logo_url}
                alt={`شعار ${snapshot.store_name}`}
                width={a4 ? 72 : 48}
                height={a4 ? 72 : 48}
                className="doc-logo"
                onError={(event) => {
                  event.currentTarget.hidden = true;
                }}
              />
            ) : null}
            <div className="min-w-0">
              <p className="doc-store">{snapshot.store_name}</p>
              {snapshot.activity ? <p className="doc-muted">{snapshot.activity}</p> : null}
              {header && header !== snapshot.store_name ? <p className="doc-muted">{header}</p> : null}
              {snapshot.phone ? (
                <p className="doc-muted">
                  <bdi dir="ltr">{snapshot.phone}</bdi>
                </p>
              ) : null}
              {snapshot.address ? <p className="doc-muted">{snapshot.address}</p> : null}
            </div>
          </div>
          <div className="doc-heading">
            <p className="doc-title">{doc.title}</p>
            {a4 ? <Rows rows={identity} /> : null}
          </div>
        </div>

        <Rows rows={a4 ? doc.meta : [...identity, ...doc.meta]} className="doc-meta" />

        {doc.sections.map((section, index) => {
          const visible = section.columns
            .map((column, position) => ({ ...column, position }))
            .filter((column) => a4 || !column.a4Only);
          return (
            <div key={section.title ?? index} className="doc-section">
              {section.title ? <p className="doc-section-title">{section.title}</p> : null}
              {section.rows.length === 0 ? (
                <p className="doc-muted">{section.empty ?? "لا توجد بيانات."}</p>
              ) : (
                <table>
                  <thead>
                    <tr>
                      {visible.map((column) => (
                        <th key={column.label} scope="col" data-align={column.align}>
                          {column.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {section.rows.map((row) => (
                      <tr key={row.key}>
                        {visible.map((column) => (
                          <td key={column.label} data-align={column.align}>
                            <Cell cell={row.cells[column.position] ?? ""} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          );
        })}

        <Rows rows={doc.summary} className="doc-summary" />
        {doc.note ? <p className="doc-note">{doc.note}</p> : null}
        {doc.signatures ? (
          <div className="doc-signatures">
            {doc.signatures.map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
        ) : null}
      </div>
      {footer ? <p className="doc-footer">{footer}</p> : null}
    </article>
  );
}
