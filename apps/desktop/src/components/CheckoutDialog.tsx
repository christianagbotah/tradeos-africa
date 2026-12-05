/**
 * CheckoutDialog — checkout modal for the POS.
 *
 * Three phases: TENDER (pick method + amount tendered) -> PENDING (offline
 * sale queued, waiting for sync) -> SUCCESS (sale applied by the server) or
 * NEEDS_REVIEW (server rejected — show evidence).
 *
 * The dialog does NOT record a sale locally — it calls
 * `runtime.captureSale()` which routes through the OfflineMutationQueue and
 * the canonical SALE_CREATE mutation. The server is authoritative for
 * pricing, stock, and accounting.
 *
 * Keyboard: Esc closes; Enter charges when tendered >= total. Receipt print
 * + cash drawer go through the tauri-api adapter (graceful browser fallback).
 */
import { useEffect, useRef, useState } from "react";
import type { DesktopCartLine, DesktopCheckoutMethod } from "../lib/types.js";
import {desktopCartPreview} from "../lib/desktop-price-review.js";
import {formatMoneyInput,parseMoneyInput,getCurrencyMeta} from "@tradeos/contracts";
import { fmtMoneyMinor, minorToMajorNumber } from "../lib/format.js";
import {
  IconClose,
  IconBanknote,
  IconCreditCard,
  IconSmartphone,
  IconCheck,
  IconPrinter,
  IconAlert,
  IconRefresh,
} from "./icons.js";
import { printReceipt, openCashDrawer, openVerifiedPaymentPage, isTauri } from "../lib/tauri-api.js";

export interface CheckoutDialogProps {
  open: boolean;
  lines: DesktopCartLine[];
  customerName: string;
  cashier: string;
  taxRate: number;
  pendingSale: boolean;
  /** Outcome of the most recent captureSale call. */
  captureOutcome: CheckoutCaptureOutcome | null;
  busy?:boolean;
  pricingReady?:boolean;
  pricingMessage?:string;
  reviewKey?:string;
  onRefreshPrices?:(()=>void)|undefined;
  currencyCode?:string;
  receiptScope?:string;
  downloadReceipt?:((saleId:string,paper:"A5"|"80mm"|"58mm")=>Promise<Uint8Array>)|undefined;
  onClose: () => void;
  onCapture: (method: DesktopCheckoutMethod) => void;
  electronicReady?:boolean;
  electronicProvider?:string|undefined;
  onRetry: () => void;
}

export type CheckoutCaptureOutcome =
  | { kind: "SYNCED"; saleId:string;totalMinor:number }
  | { kind:"DEMO";receiptNo:string }
  | {kind:"AWAITING_PAYMENT";saleId:string;totalMinor:number;checkoutUrl:string|null}
  | { kind: "PENDING" }
  | { kind: "NEEDS_REVIEW"; errorCode?: string; errorMessage?: string };

const METHODS: ReadonlyArray<{ id: DesktopCheckoutMethod; label: string; icon: typeof IconBanknote }> = [
  { id: "CASH", label: "Cash", icon: IconBanknote },
  { id: "MOMO", label: "MoMo", icon: IconSmartphone },
  { id: "ELECTRONIC", label: "Electronic", icon: IconCreditCard },
];

export function CheckoutDialog({
  open,
  lines,
  customerName,
  cashier,
  taxRate,
  pendingSale,
  captureOutcome,busy=false,pricingReady=true,pricingMessage,reviewKey,onRefreshPrices,currencyCode="GHS",receiptScope="",downloadReceipt,
  onClose,
  onCapture,
  onRetry,electronicReady=false,electronicProvider,
}: CheckoutDialogProps) {
  const [method, setMethod] = useState<DesktopCheckoutMethod>("CASH");
  const [tendered, setTendered] = useState<string>("");
  const [receivedKey,setReceivedKey]=useState<string|null>(null);

  const subtotalMinor = desktopCartPreview(lines)??NaN;
  const taxMinor = Math.round(subtotalMinor * taxRate);
  const totalMinor = subtotalMinor + taxMinor;
  const tenderedMinor=parseMoneyInput(tendered,currencyCode);
  const changeMinor=(tenderedMinor??0)-totalMinor;
  const validTotal=Number.isSafeInteger(totalMinor)&&totalMinor>=0&&lines.length>0&&lines.every(l=>Number.isSafeInteger(l.displayPriceMinor)&&l.displayPriceMinor>=0&&Number.isFinite(l.quantity)&&l.quantity>0);
  const momoKey=JSON.stringify([reviewKey,receiptScope,currencyCode,totalMinor,customerName,cashier]);
  const momoConfirmed=receivedKey===momoKey;
  const canCharge = !busy&&pricingReady&&validTotal&&(method==="CASH"?(tenderedMinor!==null&&tenderedMinor>=totalMinor):method==="MOMO"?momoConfirmed:electronicReady&&totalMinor>0);
  const money=(n:number)=>Number.isSafeInteger(n)?fmtMoneyMinor(n,currencyCode):"—";

  useEffect(() => {
    if (open) {
      setMethod("CASH");
      setTendered("");setReceivedKey(null);
    }
  }, [open]);
  useEffect(()=>{setTendered("");setReceivedKey(null);},[reviewKey]);

  // Esc closes (the global shortcut hook also handles Esc). Enter charges
  // during the tender phase.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if(busy)return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "Enter" && captureOutcome === null && canCharge && totalMinor > 0) {
        e.preventDefault();
        onCapture(method);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, captureOutcome, canCharge, method, totalMinor, onClose, onCapture,busy]);

  if (!open) return null;

  function handlePrint() {
    if(captureOutcome?.kind!=="DEMO")return;
    void printReceipt({
      receiptNo:captureOutcome.receiptNo,
      lines: lines.map((l) => ({
        name: l.displayName,
        qty: l.quantity,
        unitPrice: minorToMajorNumber(l.displayPriceMinor),
        total: minorToMajorNumber(Math.round(l.displayPriceMinor * l.quantity)),
      })),
      total: minorToMajorNumber(totalMinor),
      method,
      cashier,
      customerName,
      date: new Date().toISOString(),
    });
  }

  const exponent=getCurrencyMeta(currencyCode)?.exponent;
  const factor=exponent===undefined?null:10**exponent;
  const quickAmounts = !validTotal||factor===null?[]:[totalMinor,...[1,5,10].map(unit=>Math.ceil(totalMinor/(factor*unit))*factor*unit)]
    .filter((v,i,arr)=>Number.isSafeInteger(v)&&v>0&&arr.indexOf(v)===i)
    .slice(0, 4);

  return (
    <div className="dsk-dialog-overlay" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        className="dsk-dialog dsk-dialog--lg"
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkout-title"
      >
        <div className="dsk-dialog__head">
          <div>
            <h2 id="checkout-title" className="dsk-dialog__title">
              {captureOutcome?.kind === "SYNCED" ? "Sale complete" : captureOutcome?.kind==="DEMO"?"Demo sale only":
               captureOutcome?.kind === "AWAITING_PAYMENT" ? "Awaiting payment" :
               captureOutcome?.kind === "PENDING" ? "Sale queued" :
               captureOutcome?.kind === "NEEDS_REVIEW" ? "Sale needs review" :
               "Checkout"}
            </h2>
            <div className="dsk-dialog__sub">
              {customerName} · {cashier}
            </div>
          </div>
          <button type="button" className="dsk-dialog__close" onClick={onClose} disabled={busy} aria-label="Close checkout">
            <IconClose width={16} height={16} />
          </button>
        </div>

        {captureOutcome === null ? (
          <>
            <div className="dsk-dialog__body">
              <div className="dsk-checkout__amount">
                <div className="dsk-checkout__amount-label">Amount for review</div>
                <div className="dsk-checkout__amount-val tnum">{pricingReady?money(totalMinor):"—"}</div>
                {pricingMessage&&<p role="status">{pricingMessage}</p>}
                {onRefreshPrices&&<button type="button" className="dsk-btn dsk-btn--outline" onClick={onRefreshPrices}>Refresh prices</button>}
                {pendingSale ? (
                  <div style={{ marginTop: 6, fontSize: 12, color: "var(--tos-warning)" }}>
                    Offline — sale will sync automatically when back online.
                  </div>
                ) : null}
              </div>
              <div className="dsk-field">
                <span className="dsk-field__label">Payment method</span>
                <div className="dsk-checkout__methods">
                  {METHODS.map((m) => {
                    const Icon = m.icon;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className="dsk-paymethod"
                        data-active={method === m.id ? "true" : "false"}
                        disabled={busy||!pricingReady} onClick={() => {setMethod(m.id);setReceivedKey(null);}}
                      >
                        <Icon width={20} height={20} />
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              {method === "CASH" ? (
                <div className="dsk-field">
                  <span className="dsk-field__label">Amount tendered</span>
                  <input
                    type="text"
                    className="dsk-input dsk-input--mono"
                    inputMode="decimal"
                    placeholder={formatMoneyInput(0,currencyCode)??"0"}
                    disabled={busy||!pricingReady}
                    value={tendered}
                    onChange={(e) => setTendered(e.target.value)}
                    autoFocus
                    aria-label="Amount tendered in cash"
                  />
                  <div className="dsk-checkout__tendered">
                    {quickAmounts.map((amt, i) => (
                      <button
                        key={i}
                        type="button"
                        className="dsk-checkout__quick tnum"
                        disabled={busy||!pricingReady} onClick={() => setTendered(formatMoneyInput(amt,currencyCode)??"")}
                      >
                        {money(amt)}
                      </button>
                    ))}
                  </div>
                  {tenderedMinor!==null&&tenderedMinor>0 ? (
                    <div className={`dsk-checkout__change ${changeMinor < 0 ? "dsk-checkout__change--short" : ""}`}>
                      <span className="dsk-checkout__change-label">
                        {changeMinor < 0 ? "Short" : "Change"}
                      </span>
                      <span className="dsk-checkout__change-val tnum">
                        {money(Math.abs(changeMinor))}
                      </span>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="dsk-banner dsk-banner--info">
                  <div className="dsk-banner__body">
                    <div className="dsk-banner__title">
                      {method==="ELECTRONIC"?"Electronic collection":"Direct MoMo receipt"}
                    </div>
                    <div className="dsk-banner__text">
                      {method==="ELECTRONIC"?(electronicReady?"Hubtel will collect the customer’s payment details and authorization. The sale remains unpaid until independently verified.":(electronicProvider??"The selected provider")+" is not ready for live collection. Choose Cash or direct MoMo."):
                       "The customer transfers funds directly to your business MoMo wallet. TradeOS does not send a request in this mode."}
                      {method==="MOMO"&&<label style={{display:"flex",gap:8,marginTop:12}}><input type="checkbox" disabled={busy||!pricingReady||!validTotal} checked={momoConfirmed} onChange={e=>setReceivedKey(e.target.checked?momoKey:null)}/><span>I confirm {money(totalMinor)} has arrived in the business wallet.</span></label>}
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="dsk-dialog__foot">
              <span className="dsk-dialog__foot-info">
                <kbd style={{ fontFamily: "var(--tos-font-mono)", background: "var(--tos-surface)", border: "1px solid var(--tos-border)", borderRadius: 4, padding: "1px 5px" }}>Enter</kbd>
                to charge
              </span>
              <button type="button" className="dsk-btn dsk-btn--ghost" onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="dsk-btn dsk-btn--success"
                onClick={() => onCapture(method)}
                disabled={!canCharge}
              >
                <IconCheck width={16} height={16} />
                {method==="ELECTRONIC"?"Prepare payment":method==="MOMO"?"Record MoMo":"Charge"} {money(totalMinor)}
              </button>
            </div>
          </>
        ) : captureOutcome.kind === "SYNCED"||captureOutcome.kind==="DEMO" ? (
          <>
            <div className="dsk-dialog__body">
              <div className="dsk-success">
                <div className="dsk-success__check" aria-hidden>
                  <IconCheck width={32} height={32} />
                </div>
                <div className="dsk-success__title">{captureOutcome.kind==="SYNCED"?"Server-confirmed completed sale":"Simulated demo sale — no payment posted"}</div>
                <div className="dsk-success__receipt">{captureOutcome.kind==="SYNCED"?"Sale ID: "+captureOutcome.saleId:captureOutcome.receiptNo}</div>
                <div className="dsk-success__amount tnum">{money(captureOutcome.kind==="SYNCED"?captureOutcome.totalMinor:totalMinor)}</div>
                <div className="dsk-text-muted" style={{fontSize:"12px"}}>{captureOutcome.kind==="SYNCED"?"Recorded total from the server. Download the official receipt when connected.":"Demo preview only."}</div>
              </div>
            </div>
            <div className="dsk-dialog__foot">
              <span className="dsk-dialog__foot-info">
                <IconCheck width={13} height={13} style={{ color: "var(--tos-positive)" }} />
                {captureOutcome.kind==="SYNCED"?"Completed sale acknowledged":"Demo only"}
              </span>
              {captureOutcome.kind==="SYNCED"&&<ReceiptDownload key={receiptScope+":"+captureOutcome.saleId} saleId={captureOutcome.saleId} downloadReceipt={downloadReceipt}/>}
              {captureOutcome.kind==="DEMO"&&<button type="button" className="dsk-btn dsk-btn--outline" onClick={handlePrint}><IconPrinter width={16} height={16}/>Print demo receipt</button>}
              <button type="button" className="dsk-btn dsk-btn--primary" onClick={onClose}>
                New sale
              </button>
            </div>
          </>
        ) : captureOutcome.kind==="AWAITING_PAYMENT"?(
          <><div className="dsk-dialog__body"><h3>Payment is not yet confirmed</h3><p>Original sale: {captureOutcome.saleId}</p><p>Amount: {money(captureOutcome.totalMinor)}</p>
          {captureOutcome.checkoutUrl?<HostedCheckoutLink url={captureOutcome.checkoutUrl}/>:<p>Checkout could not be opened. Review this original sale in Posted sales; do not create another sale.</p>}
          <p>Return to Posted sales to check the original payment status. No official receipt until completion is verified.</p></div><div className="dsk-dialog__foot"><button type="button" className="dsk-btn dsk-btn--primary" onClick={onClose}>Close for review</button></div></>
        ) : captureOutcome.kind === "PENDING" ? (
          <>
            <div className="dsk-dialog__body">
              <div className="dsk-success">
                <div className="dsk-success__check" aria-hidden style={{ background: "var(--tos-warning)", color: "#fff" }}>
                  <IconAlert width={28} height={28} />
                </div>
                <div className="dsk-success__title">Sale queued for sync</div>
                <div className="dsk-success__receipt">Pending offline</div>
                <div className="dsk-success__amount tnum">{money(totalMinor)}</div>
                <div className="dsk-text-muted" style={{ fontSize: "12px" }}>
                  The sale is durably captured. It will sync automatically when the desktop is back online.
                </div>
              </div>
            </div>
            <div className="dsk-dialog__foot">
              <span className="dsk-dialog__foot-info" style={{ color: "var(--tos-warning)" }}>
                <IconAlert width={13} height={13} />
                Sale pending sync
              </span>
              <span className="dsk-text-muted">Official receipt unavailable until completion is verified.</span>
              <button type="button" className="dsk-btn dsk-btn--primary" onClick={onClose}>
                New sale
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="dsk-dialog__body">
              <div className="dsk-success">
                <div className="dsk-success__check" aria-hidden style={{ background: "var(--tos-danger)", color: "#fff" }}>
                  <IconAlert width={28} height={28} />
                </div>
                <div className="dsk-success__title">Sale needs review</div>
                <div className="dsk-success__receipt">
                  {captureOutcome.errorCode ?? "REJECTED"}
                </div>
                <div className="dsk-success__amount tnum">{money(totalMinor)}</div>
                <div className="dsk-text-muted" style={{ fontSize: "12px" }}>
                  {captureOutcome.errorMessage ?? "The server rejected this sale. The evidence is preserved for review."}
                </div>
              </div>
              <div className="dsk-banner dsk-banner--warning" style={{ marginTop: "var(--tos-space-3)" }}>
                <IconAlert className="dsk-banner__icon" />
                <div className="dsk-banner__body">
                  <div className="dsk-banner__title">Correction evidence preserved</div>
                  <div className="dsk-banner__text">
                    Check the original mutation in the sync panel and sales history. Do not create a replacement sale until the original outcome is understood.
                  </div>
                </div>
              </div>
            </div>
            <div className="dsk-dialog__foot">
              <button type="button" className="dsk-btn dsk-btn--ghost" onClick={onClose}>
                Dismiss for review
              </button>
              <button type="button" className="dsk-btn dsk-btn--outline" onClick={onRetry}>
                <IconRefresh width={15} height={15} />
                Check synchronization
              </button>
              <button type="button" className="dsk-btn dsk-btn--primary" onClick={onClose}>
                New sale
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function ReceiptDownload({saleId,downloadReceipt}:{saleId:string;downloadReceipt:CheckoutDialogProps["downloadReceipt"]}){
 const [paper,setPaper]=useState<"A5"|"80mm"|"58mm">("80mm");
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 const lock=useRef(false),live=useRef(true);
 useEffect(()=>{live.current=true;return()=>{live.current=false;}},[]);
 async function download(){
  if(lock.current||!downloadReceipt)return;
  lock.current=true;setBusy(true);setNotice("");
  try{
   const bytes=await downloadReceipt(saleId,paper);
   if(!live.current)return;
   const buffer=new ArrayBuffer(bytes.byteLength);new Uint8Array(buffer).set(bytes);
   const url=URL.createObjectURL(new Blob([buffer],{type:"application/pdf"}));
   const a=document.createElement("a");
   try{a.href=url;a.download="TradeOS-Receipt-"+saleId+"-"+paper+".pdf";document.body.appendChild(a);a.click();setNotice("PDF handed to your download manager. Open it to print.");}
   finally{a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000);}
  }catch(e){if(live.current)setNotice(e instanceof Error?e.message:"Receipt unavailable.");}
  finally{lock.current=false;if(live.current)setBusy(false);}
 }
 return <div>
  <label>Receipt paper <select aria-label="Receipt paper" value={paper} disabled={busy} onChange={e=>{const value=e.target.value;if(value==="A5"||value==="80mm"||value==="58mm")setPaper(value);}}><option value="80mm">80 mm</option><option value="58mm">58 mm</option><option value="A5">A5</option></select></label>
  <button type="button" className="dsk-btn dsk-btn--outline" disabled={busy||!downloadReceipt} onClick={()=>void download()}><IconPrinter width={16} height={16}/>{busy?"Preparing…":"Download receipt PDF"}</button>
  {!downloadReceipt&&<p>Connect online to retrieve the official PDF.</p>}
  {notice&&<p role="status">{notice}</p>}
 </div>;
}

/** Never embed a provider page into the privileged desktop webview. */
export function HostedCheckoutLink({url}:{url:string}){
 const [notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
 const lock=useRef(false),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 async function open(){
  if(lock.current)return;lock.current=true;setBusy(true);setNotice("");
  try{await openVerifiedPaymentPage(url);if(mounted.current)setNotice("Payment page sent to the system browser. Return here to verify the original sale.");}
  catch{if(mounted.current)setNotice("Could not open the browser. Use the original payment link below.");}
  finally{lock.current=false;if(mounted.current)setBusy(false);}
 }
 return <div style={{display:"grid",gap:8}}>
 {isTauri()?<button type="button" className="dsk-btn dsk-btn--primary" disabled={busy} onClick={()=>void open()}>{busy?"Opening…":"Open secure payment page"}</button>:null}
 <label>Secure payment page<input aria-label="Original secure payment page" readOnly className="dsk-input" value={url} onFocus={e=>e.target.select()}/></label>
 <button type="button" className="dsk-btn dsk-btn--outline" onClick={()=>{if(!navigator.clipboard){setNotice("Select and copy the original payment link.");return;}void navigator.clipboard.writeText(url).then(()=>{if(mounted.current)setNotice("Payment link copied. Open it in your browser.");}).catch(()=>{if(mounted.current)setNotice("Select and copy the original payment link.");});}}>Copy payment link</button>
 <p>Only the provider can collect payment credentials. Opening a payment page does not confirm payment.</p>{notice&&<p role="status">{notice}</p>}</div>;
}
