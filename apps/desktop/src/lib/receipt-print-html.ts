export interface ReceiptPayload {
  receiptNo: string;
  lines: ReadonlyArray<{ name: string; qty: number; unitPrice: number; total: number }>;
  total: number;
  method: string;
  cashier: string;
  customerName: string;
  date: string;
}

/** Build printable receipt markup; all caller-supplied text is escaped. */
export function renderReceiptPrintHtml(payload: ReceiptPayload): string {
  const lines = payload.lines
    .map(
      (l) =>
        `<tr><td>${escapeHtml(String(l.qty))}× ${escapeHtml(l.name)}</td><td style="text-align:right">${l.total.toFixed(2)}</td></tr>`,
    )
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(payload.receiptNo)}</title>
  <style>
    body{font-family:ui-monospace,Menlo,monospace;font-size:12px;padding:16px;color:#000}
    h1{font-size:14px;margin:0 0 4px}
    .m{color:#444;font-size:11px;margin:2px 0}
    table{width:100%;border-collapse:collapse;margin:8px 0}
    td{padding:2px 0;border-bottom:1px dashed #ccc}
    .t{font-size:16px;font-weight:700;margin-top:8px}
    .f{margin-top:14px;font-size:10px;color:#666;text-align:center}
  </style></head><body>
  <h1>TradeOS Africa</h1>
  <div class="m">Receipt: ${escapeHtml(payload.receiptNo)}</div>
  <div class="m">Cashier: ${escapeHtml(payload.cashier)}</div>
  <div class="m">Customer: ${escapeHtml(payload.customerName)}</div>
  <div class="m">Date: ${escapeHtml(payload.date)}</div>
  <table>${lines}</table>
  <div class="t">Total: GHS ${payload.total.toFixed(2)}</div>
  <div class="m">Paid via: ${escapeHtml(payload.method)}</div>
  <div class="f">Thank you · TradeOS Desktop</div>
  <script>window.onload=function(){window.print()}</script>
  </body></html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

