import { test } from "vitest";
import assert from "node:assert/strict";
import { renderReceiptPrintHtml, type ReceiptPayload } from "./receipt-print-html.js";

const receipt: ReceiptPayload = {
  receiptNo: "R-42",
  lines: [{ name: "Tea & bread", qty: 2, unitPrice: 5, total: 10 }],
  total: 10,
  method: "Cash",
  cashier: "Cashier",
  customerName: "Customer",
  date: "2026-12-03",
};

test("preserves normal receipt details and printable totals", () => {
  const html = renderReceiptPrintHtml(receipt);
  assert.ok(html.includes("<title>R-42</title>"));
  assert.ok(html.includes("2× Tea &amp; bread"));
  assert.ok(html.includes("10.00"));
  assert.ok(html.includes("Paid via: Cash"));
});

test("escapes receipt numbers in both title and receipt body", () => {
  const html = renderReceiptPrintHtml({ ...receipt, receiptNo: "R <review> & \"quoted\" 'copy'" });
  const escaped = "R &lt;review&gt; &amp; &quot;quoted&quot; &#39;copy&#39;";
  assert.ok(html.includes("<title>" + escaped + "</title>"));
  assert.ok(html.includes("Receipt: " + escaped));
  assert.ok(!html.includes("<review>"));
});

test("renders all supplied text fields as literal text", () => {
  const text = "A < B & C > D";
  const html = renderReceiptPrintHtml({
    ...receipt,
    lines: [{ ...receipt.lines[0]!, name: text }],
    cashier: text,
    customerName: text,
    method: text,
    date: text,
  });
  assert.equal(html.split("A &lt; B &amp; C &gt; D").length - 1, 5);
  assert.ok(!html.includes(text));
});
