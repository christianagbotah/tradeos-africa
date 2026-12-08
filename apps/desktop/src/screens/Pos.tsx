/**
 * Pos — the counter POS workspace.
 *
 * Product browser (left) + cart panel (right) + checkout dialog. Fully
 * keyboard-operable: F1 help, F2 search, F4 customer, F9 charge, Esc close.
 *
 * Sale capture flows through the DesktopRuntime.captureSale() which routes
 * the canonical SALE_CREATE mutation through the OfflineMutationQueue. The
 * server is authoritative for pricing, stock, and accounting; the cart shows
 * display-only previews.
 *
 * State handling:
 *   - DEMO MODE: renders sample catalog with a DemoBanner; checkout is
 *     toast-only (no real mutation).
 *   - SIGNED OUT: renders an AccessState ("sign-in-required").
 *   - READY: loads live commerce via runtime.loadCommerce(online); captureSale
 *     returns SYNCED | PENDING | NEEDS_REVIEW.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  DesktopCartLine,
  DesktopCustomerRow,
  DesktopCheckoutMethod,
  DesktopSellableItem,
  ScreenId,
} from "../lib/types.js";
import {
  SAMPLE_CUSTOMERS,
  SAMPLE_SELLABLE_ITEMS,
} from "../lib/sample-data.js";
import {
  addCartItem,
  displayCartTotalMinor,
  type DesktopCommerceSnapshot,
  type DesktopRuntime,
  type DesktopReadyState,
  type DesktopSaleCaptureResult,
  projectSellableItems,
  removeCartLine,
  setCartQuantity,
} from "../lib/desktop-runtime.js";
import type {
  DesktopCatalogResponse,
  DesktopInventoryResponse,
} from "../lib/desktop-api-client.js";
import {canReadDesktopCustomers,verifiedCustomerDirectory} from "../lib/customer-directory.js";
import {desktopCartStockError,DesktopStockLimitError} from "../lib/desktop-stock-guard.js";
import {desktopCartPreview,verifiedDesktopQuote} from "../lib/desktop-price-review.js";
import { fmtMoneyMinor } from "../lib/format.js";
import { PosBrowser } from "../components/PosBrowser.js";
import { PosCart } from "../components/PosCart.js";
import { CheckoutDialog, type CheckoutCaptureOutcome } from "../components/CheckoutDialog.js";
import { AccessState } from "../components/AccessState.js";
import { DemoBanner } from "../components/DemoBanner.js";
import { buildPosShortcutMap, useKeyboardShortcuts } from "../hooks/useKeyboardShortcuts.js";
import {
  IconSell,
  IconClose,
  IconKeyboard,
  IconSearch,
  IconCheck,
  IconAlert,
} from "../components/icons.js";

const TAX_RATE = 0.0; // VAT is line-inclusive; the server computes tax.

export interface PosProps {
  runtime: DesktopRuntime | null;
  ready: DesktopReadyState | null;
  online: boolean;
  demoMode: boolean;
  onSignIn: () => void;
  onNavigate: (id: ScreenId) => void;
}

export function Pos({ runtime, ready, online, demoMode, onSignIn }: PosProps) {
  const [items, setItems] = useState<readonly DesktopSellableItem[]>(demoMode ? SAMPLE_SELLABLE_ITEMS : []);
  type PickerCustomer=Pick<DesktopCustomerRow,"id"|"name"|"phone"|"balanceMinor"|"active">;
  const [customers,setCustomers]=useState<readonly PickerCustomer[]>(demoMode?SAMPLE_CUSTOMERS:[]);
  const [customerSearch,setCustomerSearch]=useState("");
  const [customerError,setCustomerError]=useState("");
  const [customerLoading,setCustomerLoading]=useState(false);
  const [commerceSource, setCommerceSource] = useState<"LIVE" | "CACHE" | "DEMO" | null>(demoMode ? "DEMO" : null);
  const [warning, setWarning] = useState<string | null>(null);
  const [commerceError, setCommerceError] = useState<string | null>(null);
  const commerceSequence=useRef(0);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [lines, setLines] = useState<DesktopCartLine[]>([]);
  const cartRef=useRef<DesktopCartLine[]>([]);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [captureOutcome, setCaptureOutcome] = useState<CheckoutCaptureOutcome | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [provider,setProvider]=useState<{key:string;provider:string;enabled:boolean}|null>(null);
  const providerKey=JSON.stringify([ready?.user.id,ready?.business.id,ready?.branch.id,ready?.membership.role,ready?.business.currencyCode]);
  useEffect(()=>{
    let active=true;setProvider(null);
    if(checkoutOpen&&online&&!demoMode&&runtime?.api.getPosElectronicReadiness&&ready){
      void runtime.api.getPosElectronicReadiness({userId:ready.user.id,businessId:ready.business.id,role:ready.membership.role,staffId:ready.membership.staffId},ready.business.currencyCode).then(r=>{if(active)setProvider({key:providerKey,...r});}).catch(()=>{if(active)setProvider(null);});
    }
    return()=>{active=false;};
  },[checkoutOpen,online,demoMode,runtime,providerKey]);
  const captureLock=useRef(false);
  const [quoteRevision,setQuoteRevision]=useState(0);
  const [priceReview,setPriceReview]=useState<{key:string;cart:DesktopCartLine[];totalMinor:number}|null>(null);
  const [quoteFailure,setQuoteFailure]=useState<string|null>(null);
  const quoteKey=JSON.stringify([ready?.user.id,ready?.membership.businessId,ready?.branch.id,ready?.membership.role,customerId,online,quoteRevision,lines.map(l=>[l.itemId,l.saleUnitCode,l.quantity,l.displayPriceMinor])]);
  const activeQuote=priceReview?.key===quoteKey?priceReview:null;
  const needsQuote=online&&!demoMode;
  const reviewedCart=needsQuote&&activeQuote?activeQuote.cart:lines;
  const pricingReady=!desktopCartStockError(reviewedCart,items)&&desktopCartPreview(reviewedCart)!==null&&reviewedCart.length>0&&(!needsQuote||!!activeQuote);
  useEffect(()=>{
    if(!checkoutOpen||!needsQuote||!runtime||!ready||captureOutcome!==null)return;
    let active=true;
    setQuoteFailure(null);
    setPriceReview(null);
    const scope=JSON.stringify([ready.user.id,ready.membership.businessId,ready.branch.id,ready.membership.role]);
    void runtime.api.getSaleQuote(ready.membership.businessId,ready.branch.id,customerId,lines.map(l=>({itemId:l.itemId,unitCode:l.saleUnitCode,quantity:l.quantity}))).then(raw=>{
      const current=runtime.getCurrentReadyState();
      if(!current||JSON.stringify([current.user.id,current.membership.businessId,current.branch.id,current.membership.role])!==scope)throw Error("Business session changed.");
      const quote=verifiedDesktopQuote(raw,lines,ready.branch.id,customerId);
      if(!quote)throw Error("Inconsistent pricing response.");
      if(active)setPriceReview({key:quoteKey,...quote});
    }).catch(()=>{if(active)setQuoteFailure(quoteKey);});
    return()=>{active=false;};
  },[checkoutOpen,needsQuote,runtime,quoteKey,captureOutcome]);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Load commerce (live or cached) when ready. Demo mode skips this.
  useEffect(() => {
    if (demoMode || !runtime || !ready) return;
    let cancelled = false;
    const request=++commerceSequence.current;
    setCommerceError(null);
    runtime.loadCommerce(online)
      .then((snap: DesktopCommerceSnapshot) => {
        if (cancelled||request!==commerceSequence.current) return;
        setItems(snap.items);
        setCommerceSource(snap.source);
        setWarning(snap.warning);
      })
      .catch((e: unknown) => {
        if (cancelled||request!==commerceSequence.current) return;
        setCommerceError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [demoMode, runtime, ready, online]);

  useEffect(()=>{
    if(demoMode||!customerOpen||!ready||!runtime)return;
    let active=true;setCustomers([]);setCustomerError("");setCustomerLoading(false);
    if(!online||!canReadDesktopCustomers(ready.membership.role)){setCustomerError("Connect online with customer-directory access to choose a customer.");return;}
    setCustomerLoading(true);
    const actor={userId:ready.user.id,businessId:ready.business.id,role:ready.membership.role,staffId:ready.membership.staffId};
    const timer=window.setTimeout(()=>{void runtime.api.getCustomerDirectory(actor,customerSearch).then(raw=>{
      const current=runtime.getCurrentReadyState();
      if(!current||current.user.id!==actor.userId||current.business.id!==actor.businessId||current.membership.role!==actor.role||current.membership.staffId!==actor.staffId||!verifiedCustomerDirectory(raw))throw Error("Customer directory unavailable");
      if(active)setCustomers(raw.customers.filter(c=>c.active));
    }).catch(()=>{if(active)setCustomerError("Could not verify customers. Change the search or reconnect.");}).finally(()=>{if(active)setCustomerLoading(false);});},250);
    return()=>{active=false;window.clearTimeout(timer);};
  },[runtime,ready,customerOpen,customerSearch,online,demoMode]);
  const [selectedCustomerName,setSelectedCustomerName]=useState<string|null>(null);

  const categories = useMemo(() => {
    // Sample/demo categories: derive from SKU prefix until live catalog lands.
    const set = new Set<string>();
    for (const item of items) {
      if (item.sku) {
        const prefix = item.sku.split("-")[0];
        if (prefix) set.add(prefix);
      }
    }
    return Array.from(set).sort();
  }, [items]);

  function flash(msg: string) {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  }

  function applyCart(next:DesktopCartLine[],check:boolean){
    if(check){const error=desktopCartStockError(next,items);if(error){flash(error);return;}}
    cartRef.current=next;setLines(next);
  }
  function addToCart(item: DesktopSellableItem) {
    applyCart(addCartItem(cartRef.current,item),true);
  }
  function inc(key: string) {
    applyCart(cartRef.current.map(l=>l.key===key?{...l,quantity:l.quantity+1}:l),true);
  }
  function dec(key: string) {
    applyCart(cartRef.current.map(l=>l.key===key?{...l,quantity:l.quantity-1}:l).filter(l=>l.quantity>0),false);
  }
  function removeLine(key: string) {
    applyCart(removeCartLine(cartRef.current,key),false);
  }
  function clearCart() {applyCart([],false);}

  function focusSearch() {
    const el = document.getElementById("pos-product-search") as HTMLInputElement | null;
    el?.focus();
    el?.select();
  }
  function openCustomer() {
    setCustomerOpen(true);
  }
  function openCheckout() {
    if(checkoutOpen||captureLock.current)return;
    if (lines.length === 0) {
      flash("Add items to the cart before charging.");
      return;
    }
    const stockError=desktopCartStockError(cartRef.current,items);if(stockError){flash(stockError);return;}
    setCaptureOutcome(null);
    setPriceReview(null);setQuoteFailure(null);setQuoteRevision(n=>n+1);
    setCheckoutOpen(true);
  }
  function closeTop() {
    if (checkoutOpen) {
      handleCheckoutClose();
      return;
    }
    if (customerOpen) {
      setCustomerOpen(false);
      return;
    }
    if (helpOpen) {
      setHelpOpen(false);
      return;
    }
    if (query) {
      setQuery("");
      return;
    }
  }

  const shortcutMap = useMemo(
    () =>
      buildPosShortcutMap({
        onHelp: (e) => {
          e.preventDefault();
          setHelpOpen((v) => !v);
        },
        onFocusSearch: (e) => {
          e.preventDefault();
          focusSearch();
        },
        onOpenCustomer: (e) => {
          e.preventDefault();
          openCustomer();
        },
        onCharge: (e) => {
          e.preventDefault();
          openCheckout();
        },
        onClose: (e) => {
          e.preventDefault();
          closeTop();
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [checkoutOpen, customerOpen, helpOpen, query, lines.length,captureOutcome,items],
  );
  useKeyboardShortcuts(shortcutMap, { enabled: true });

  async function refreshStockAfterCapture(){
    if(!runtime||!ready||!online||demoMode)return;
    const request=++commerceSequence.current;
    const expected=JSON.stringify([ready.user.id,ready.business.id,ready.branch.id,ready.membership.role,ready.membership.staffId]);
    const current=()=>{const r=runtime.getCurrentReadyState();return request===commerceSequence.current&&!!r&&JSON.stringify([r.user.id,r.business.id,r.branch.id,r.membership.role,r.membership.staffId])===expected;};
    try{
      const snap=await runtime.loadCommerce(true);
      if(current()){setItems(snap.items);setCommerceSource(snap.source);setWarning(snap.warning);setCommerceError(null);}
    }catch{if(current())setWarning("Current stock could not be refreshed. Review branch inventory before collecting another payment.");}
  }

  async function handleCapture(method: DesktopCheckoutMethod) {
    if(captureLock.current||captureOutcome!==null||!checkoutOpen)return;
    if(!pricingReady||(method==="ELECTRONIC"&&(!online||provider?.key!==providerKey||!provider.enabled)))return;
    if (demoMode) {
      // Demo mode: fake the sale with a random receipt no.
      const no = `RCP-DEMO-${String(Math.floor(Math.random() * 90000) + 10000)}`;
      setCaptureOutcome({ kind: "DEMO", receiptNo: no });
      if (method === "CASH") {
        // No cash drawer in demo mode.
      }
      return;
    }
    if (!runtime || !ready) return;
    captureLock.current=true;
    setCapturing(true);
    try {
      const result: DesktopSaleCaptureResult = await runtime.captureSale({
        cart: reviewedCart,
        paymentMethod: method,
        ...(customerId ? { customerId } : {}),
        online,
      });
      if(result.outcome==="SYNCED"&&result.pendingElectronicSale){
        const original=result.pendingElectronicSale;
        setCaptureOutcome({kind:"AWAITING_PAYMENT",...original,checkoutUrl:null});
        const current=()=>{const now=runtime.getCurrentReadyState();return !!now&&JSON.stringify([now.user.id,now.business.id,now.branch.id,now.membership.role,now.business.currencyCode])===providerKey;};
        try{
          if(!current()||!runtime.api.preparePosElectronicCheckout)throw Error("Workspace changed.");
          const url=await runtime.api.preparePosElectronicCheckout({userId:ready.user.id,businessId:ready.business.id,role:ready.membership.role,staffId:ready.membership.staffId},ready.branch.id,original.saleId,original.totalMinor,crypto.randomUUID());
          if(current())setCaptureOutcome({kind:"AWAITING_PAYMENT",...original,checkoutUrl:url});
        }catch{/* The original pending sale stays available for review. */}
      } else if (result.outcome === "SYNCED"&&result.completedSale) {
        setCaptureOutcome({kind:"SYNCED",saleId:result.completedSale.saleId,totalMinor:result.completedSale.totalMinor});
      } else if (result.outcome === "PENDING") {
        setCaptureOutcome({ kind: "PENDING" });
      } else {
        setCaptureOutcome({
          kind: "NEEDS_REVIEW",
          ...(result.errorCode ? { errorCode: result.errorCode } : {}),
          ...(result.errorMessage ? { errorMessage: result.errorMessage } : {}),
        });
      }
    } catch (e) {
      if(e instanceof DesktopStockLimitError){flash(e.message+(method==="MOMO"?" If funds already arrived, reconcile the original transfer before collecting again.":""));setCheckoutOpen(false);return;}
      setCaptureOutcome({kind:"NEEDS_REVIEW",errorCode:"CAPTURE_UNCONFIRMED",errorMessage:"Sale outcome is unconfirmed. Check sales history and local queue before recording another sale."});
    } finally {
      await refreshStockAfterCapture();
      captureLock.current=false;
      setCapturing(false);
    }
  }

  async function handleRetry() {
    if (!runtime) return;
    if(captureLock.current)return;
    try {
      await runtime.flush(online);
      flash("Synchronization checked. Review sale history and the sync panel; do not re-charge this order.");
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e));
    }
  }

  function handleCheckoutClose() {
    if(captureLock.current)return;
    setCheckoutOpen(false);
    // If the dialog closed from the success/pending/needs-review panel,
    // start a fresh sale.
    if (captureOutcome) {
      clearCart();
      setCustomerId(null);
      setCaptureOutcome(null);
    }
  }

  const customerName=customerId?selectedCustomerName??"Selected customer":"Walk-in";
  const pendingSale = ready?.queue.pending !== 0 && ready?.queue.pending !== undefined;

  if (!demoMode && (!ready || !runtime)) {
    return (
      <div className="dsk-screen">
        <div className="dsk-screen__head" style={{ marginBottom: "var(--tos-space-1)" }}>
          <div>
            <div className="dsk-screen__eyebrow">Counter workspace</div>
            <h1 className="dsk-screen__title">Sell</h1>
          </div>
        </div>
        <AccessState kind="sign-in-required" onSignIn={onSignIn} />
      </div>
    );
  }

  if (!demoMode && commerceError && items.length === 0) {
    return (
      <div className="dsk-screen">
        <div className="dsk-screen__head" style={{ marginBottom: "var(--tos-space-1)" }}>
          <div>
            <div className="dsk-screen__eyebrow">Counter workspace</div>
            <h1 className="dsk-screen__title">Sell</h1>
          </div>
        </div>
        <AccessState kind="api-unavailable" detail={commerceError} />
      </div>
    );
  }

  return (
    <div className="dsk-screen" style={{ gap: "var(--tos-space-3)" }}>
      <div className="dsk-screen__head" style={{ marginBottom: "var(--tos-space-1)" }}>
        <div>
          <div className="dsk-screen__eyebrow">Counter workspace</div>
          <h1 className="dsk-screen__title">Sell</h1>
        </div>
        <div className="dsk-screen__actions">
          <button
            type="button"
            className="dsk-btn dsk-btn--outline dsk-btn--sm"
            onClick={() => setHelpOpen(true)}
          >
            <IconKeyboard width={15} height={15} />
            Shortcuts
            <kbd style={{ fontFamily: "var(--tos-font-mono)", fontSize: 10, background: "var(--tos-surface-soft)", border: "1px solid var(--tos-border)", borderRadius: 4, padding: "1px 5px" }}>F1</kbd>
          </button>
        </div>
      </div>

      {demoMode ? <DemoBanner /> : null}
      {!demoMode && warning ? (
        <div className="dsk-banner dsk-banner--warning" role="status">
          <IconAlert className="dsk-banner__icon" />
          <div className="dsk-banner__body">
            <div className="dsk-banner__title">Catalog warning</div>
            <div className="dsk-banner__text">{warning}</div>
          </div>
        </div>
      ) : null}
      {!demoMode && commerceSource === "CACHE" ? (
        <div className="dsk-banner dsk-banner--info" role="status">
          <div className="dsk-banner__body">
            <div className="dsk-banner__text">Showing cached catalog (offline). Sales will queue and sync when back online.</div>
          </div>
        </div>
      ) : null}

      <div className="dsk-pos">
        <div className="dsk-pos__left">
          <PosBrowser
            items={items}
            query={query}
            onQueryChange={setQuery}
            category={category}
            onCategoryChange={setCategory}
            categories={categories}
            onAdd={addToCart}
            isSample={demoMode}
            currencyCode={ready?.business.currencyCode??"GHS"}
          />
        </div>
        <div className="dsk-pos__right">
          <PosCart
            lines={lines}
            customerName={customerName}
            onPickCustomer={openCustomer}
            onInc={inc}
            onDec={dec}
            onRemove={removeLine}
            onClear={clearCart}
            onCharge={openCheckout}
            taxRate={TAX_RATE}
            pendingSale={pendingSale || false}
            currencyCode={ready?.business.currencyCode??"GHS"}
          />
        </div>
      </div>

      <CheckoutDialog
        open={checkoutOpen}
        lines={reviewedCart}
        customerName={customerName}
        cashier={ready?.user.displayName ?? "Operator"}
        taxRate={TAX_RATE}
        pendingSale={pendingSale || false}
        captureOutcome={captureOutcome}
        busy={capturing}
        pricingReady={pricingReady}
        electronicReady={online&&provider?.key===providerKey&&provider.enabled}
        electronicProvider={provider?.key===providerKey?provider.provider:undefined}
        pricingMessage={needsQuote?(activeQuote?"Current server quote · revalidated when recorded":quoteFailure===quoteKey?"Current prices could not be verified. Refresh before collecting payment.":"Verifying current prices…"):"Cached prices · changes require review at synchronization"}
        reviewKey={quoteKey+":"+(activeQuote?.totalMinor??"pending")}
        onRefreshPrices={needsQuote&&quoteFailure===quoteKey?()=>setQuoteRevision(n=>n+1):undefined}
        currencyCode={ready?.business.currencyCode??"GHS"}
        receiptScope={ready?JSON.stringify([ready.user.id,ready.business.id,ready.branch.id]):""}
        downloadReceipt={online&&runtime&&ready&&!demoMode?async(saleId,paper)=>{
          const scope=JSON.stringify([ready.user.id,ready.business.id,ready.branch.id]);
          const bytes=await runtime.api.downloadReceiptPdf(ready.business.id,ready.branch.id,saleId,paper);
          const current=runtime.getCurrentReadyState();
          if(!current||JSON.stringify([current.user.id,current.business.id,current.branch.id])!==scope)throw new Error("Business session changed during receipt delivery.");
          return bytes;
        }:undefined}
        onClose={handleCheckoutClose}
        onCapture={(method) => void handleCapture(method)}
        onRetry={() => void handleRetry()}
      />

      {customerOpen ? (
        <CustomerPickerDialog
          customers={customers}
          currencyCode={ready?.business.currencyCode??"GHS"}
          remote={!demoMode}
          query={customerSearch}
          onQuery={setCustomerSearch}
          loading={customerLoading}
          error={customerError}
          selectedId={customerId}
          onPick={(c) => {
            setCustomerId(c.id);setSelectedCustomerName(c.name);
            setCustomerOpen(false);
            flash(`Customer: ${c.name}`);
          }}
          onClear={() => {
            setCustomerId(null);setSelectedCustomerName(null);
            setCustomerOpen(false);
          }}
          onClose={() => setCustomerOpen(false)}
        />
      ) : null}

      {helpOpen ? <HelpDialog onClose={() => setHelpOpen(false)} /> : null}

      {toast ? (
        <div
          role="status"
          style={{
            position: "fixed",
            bottom: 24,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 200,
            background: "var(--tos-midnight)",
            color: "#fff",
            padding: "10px 16px",
            borderRadius: 10,
            fontSize: 13,
            fontWeight: 600,
            boxShadow: "var(--tos-shadow-2)",
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          <IconCheck width={15} height={15} style={{ color: "var(--tos-positive)" }} />
          {toast}
        </div>
      ) : null}
      {capturing ? (
        <div
          role="status"
          style={{
            position: "fixed",
            bottom: 24,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 200,
            background: "var(--tos-midnight)",
            color: "#fff",
            padding: "10px 16px",
            borderRadius: 10,
            fontSize: 13,
            fontWeight: 600,
          }}
        >
          Capturing sale\u2026
        </div>
      ) : null}
    </div>
  );
}

/* --- Inline customer picker ------------------------------------------- */
function CustomerPickerDialog({
  customers,currencyCode,remote,query,onQuery,loading,error,
  selectedId,
  onPick,
  onClear,
  onClose,
}: {
  customers: readonly Pick<DesktopCustomerRow,"id"|"name"|"phone"|"balanceMinor"|"active">[];
  currencyCode:string;remote:boolean;query:string;onQuery:(q:string)=>void;loading:boolean;error:string;
  selectedId: string | null;
  onPick: (c: Pick<DesktopCustomerRow,"id"|"name"|"phone"|"balanceMinor"|"active">) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const filtered = remote?customers:customers.filter(
    (c) =>
      !q ||
      c.name.toLowerCase().includes(q.toLowerCase()) ||
      (c.phone ?? "").includes(q),
  );
  return (
    <div
      className="dsk-dialog-overlay"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="dsk-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cust-title"
      >
        <div className="dsk-dialog__head">
          <div>
            <h2 id="cust-title" className="dsk-dialog__title">
              Select customer
            </h2>
            <div className="dsk-dialog__sub">Walk-in is the default</div>
          </div>
          <button type="button" className="dsk-dialog__close" onClick={onClose} aria-label="Close">
            <IconClose width={16} height={16} />
          </button>
        </div>
        <div className="dsk-dialog__body">
          <div className="dsk-cmdbar__search">
            <IconSearch className="dsk-cmdbar__search-icon" />
            <input
              type="search"
              className="dsk-cmdbar__search-input"
              placeholder="Search by name or phone\u2026"
              value={remote?query:q}
              maxLength={160}
              onChange={(e) => remote?onQuery(e.target.value):setQ(e.target.value)}
              autoFocus
              aria-label="Search customers"
            />
          </div>
          {error?<p role="alert">{error}</p>:loading?<p role="status">Searching customers…</p>:remote?<p className="dsk-text-muted">Active customers only · up to 200 server matches.</p>:null}
          <div className="dsk-table__wrap" style={{ maxHeight: "320px" }}>
            <table className="dsk-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Phone</th>
                  <th data-num>Balance</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => (
                  <tr
                    key={c.id}
                    data-clickable="true"
                    tabIndex={0}
                    onClick={() => onPick(c)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") onPick(c);
                    }}
                  >
                    <td>
                      <div className="dsk-table__cell-main">{c.name}</div>
                      <div className="dsk-table__cell-sub">{c.active ? "Active" : "Inactive"}</div>
                    </td>
                    <td className="dsk-table__cell-mono">{c.phone ?? "—"}</td>
                    <td data-num>
                      <span className={c.balanceMinor > 0 ? "dsk-text-neg" : "dsk-text-muted"}>
                        {fmtMoneyMinor(c.balanceMinor,currencyCode)}
                      </span>
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="dsk-table__empty">
                      No customers match "{q}"
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
        <div className="dsk-dialog__foot">
          <button type="button" className="dsk-btn dsk-btn--ghost" onClick={onClear}>
            Use walk-in
          </button>
          <button type="button" className="dsk-btn dsk-btn--outline" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

/* --- Inline help dialog ----------------------------------------------- */
function HelpDialog({ onClose }: { onClose: () => void }) {
  const rows: ReadonlyArray<{ keys: string[]; label: string }> = [
    { keys: ["F1"], label: "Open / close this shortcuts panel" },
    { keys: ["F2"], label: "Focus the product search box" },
    { keys: ["F4"], label: "Open the customer selector" },
    { keys: ["F9"], label: "Charge the current cart" },
    { keys: ["Enter"], label: "In checkout: confirm charge" },
    { keys: ["Esc"], label: "Close the topmost dialog / clear search" },
  ];
  return (
    <div
      className="dsk-dialog-overlay"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="dsk-dialog" role="dialog" aria-modal="true" aria-labelledby="help-title">
        <div className="dsk-dialog__head">
          <div>
            <h2 id="help-title" className="dsk-dialog__title">
              Keyboard shortcuts
            </h2>
            <div className="dsk-dialog__sub">The POS is fully operable by keyboard</div>
          </div>
          <button type="button" className="dsk-dialog__close" onClick={onClose} aria-label="Close">
            <IconClose width={16} height={16} />
          </button>
        </div>
        <div className="dsk-dialog__body">
          <div className="dsk-table__wrap" style={{ maxHeight: "none" }}>
            <table className="dsk-table">
              <thead>
                <tr>
                  <th style={{ width: "140px" }}>Key</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.label}>
                    <td>
                      <span style={{ display: "inline-flex", gap: 4 }}>
                        {r.keys.map((k) => (
                          <kbd
                            key={k}
                            style={{
                              fontFamily: "var(--tos-font-mono)",
                              fontSize: 11,
                              background: "var(--tos-surface-soft)",
                              border: "1px solid var(--tos-border)",
                              borderRadius: 4,
                              padding: "2px 6px",
                              fontWeight: 700,
                              color: "var(--tos-text-strong)",
                            }}
                          >
                            {k}
                          </kbd>
                        ))}
                      </span>
                    </td>
                    <td>{r.label}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="dsk-banner dsk-banner--info">
            <IconKeyboard className="dsk-banner__icon" />
            <div className="dsk-banner__body">
              <div className="dsk-banner__title">Barcode scanners work out of the box</div>
              <div className="dsk-banner__text">
                USB HID scanners type into the focused search field (F2). Scan a code to jump
                straight to the matching product and press Enter to add it.
              </div>
            </div>
          </div>
          <div className="dsk-banner dsk-banner--neutral">
            <IconSell className="dsk-banner__icon" />
            <div className="dsk-banner__body">
              <div className="dsk-banner__title">Server-authoritative checkout</div>
              <div className="dsk-banner__text">
                The cart sends only <code>itemId</code>, <code>saleUnitCode</code> and
                <code>quantity</code> per line. The server computes prices, taxes, stock
                validation and accounting.
              </div>
            </div>
          </div>
        </div>
        <div className="dsk-dialog__foot">
          <button type="button" className="dsk-btn dsk-btn--primary" onClick={onClose}>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
