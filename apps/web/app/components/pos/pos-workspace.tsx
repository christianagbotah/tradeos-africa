"use client";

import {TabCheckoutGuard} from "./tab-checkout-guard";
import { confirmAction } from "../ui/action-dialog";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {registerUpdateDraft} from "../../../lib/update-safety";
import {cartStockError,addStockLine} from "../../../lib/pos-stock-guard";
import {cartSubtotalPreviewMinor} from "../../../lib/cart-preview";
import { formatMoney } from "@tradeos/contracts";
import { useWorkspace } from "../workspace/use-workspace";
import { projectSellableItems, indexInventory, type SellableItem } from "../../../lib/catalog-read-model";
import { ProductBrowser } from "./product-browser";
import { QuickServe } from "./quick-serve";
import { CartPanel, type CartLine } from "./cart-panel";
import { CheckoutSheet } from "./checkout-sheet";
import { Button } from "../ui/button";
import { IconSell } from "../ui/icons";
import { VoiceSaleAssistant } from "./voice-sale-assistant";
import { PosAttendantCashShift } from "./pos-attendant-cash-shift";
import type { VoicePayment,VoiceCheckoutSuggestion } from "../../../lib/voice-transaction-draft";

export function PosWorkspace(){return <TabCheckoutGuard renderPos={refreshRecovery=><PosWorkspaceBody refreshRecovery={refreshRecovery}/>}/>;}
function PosWorkspaceBody({refreshRecovery}:{refreshRecovery:()=>void}) {
  const { catalog, inventory, customers, session, role, queue, bump, businessContext } = useWorkspace();
  const [lines, setLines] = useState<CartLine[]>([]);
  const cartRef=useRef<CartLine[]>([]);
  const [stockNotice,setStockNotice]=useState<string|null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [quickMode, setQuickMode] = useState(false);
  const [voiceCustomerId,setVoiceCustomerId]=useState<string|null>(null);
  const [voicePayment,setVoicePayment]=useState<VoicePayment>("UNSPECIFIED");
  const [voicePaymentSuggestion,setVoicePaymentSuggestion]=useState<VoiceCheckoutSuggestion|null>(null);

  useLayoutEffect(()=>{
    if(lines.length>0||checkoutOpen||voiceOpen)return registerUpdateDraft();
  },[lines.length,checkoutOpen,voiceOpen]);

  const cashOnly = role === "POS_ATTENDANT";
  const currencyCode = session?.currencyCode ?? "GHS";
  const online = queue.online;
  const modeKey = session ?
    "tradeos.pos.quick-mode.v1:"+encodeURIComponent(session.businessId)+":"+
    encodeURIComponent(session.branchId) : null;
  useEffect(() => {
    if (!modeKey) return;
    try { setQuickMode(window.localStorage.getItem(modeKey)==="quick"); }
    catch { setQuickMode(false); }
  }, [modeKey]);
  const selectMode = (quick: boolean) => {
    if (lines.length>0 || checkoutOpen) return;
    setQuickMode(quick);
    if (modeKey) {
      try { window.localStorage.setItem(modeKey,quick?"quick":"standard"); }
      catch { /* Device privacy setting: mode will remain in memory. */ }
    }
  };

  // Canonical sellable projection — one tile per (item, sellable unit with a
  // price). Same semantics as the mobile client (apps/mobile/src/pos-model.ts).
  const sellable = useMemo(
    () => projectSellableItems(catalog, indexInventory(inventory)),
    [catalog, inventory],
  );

  const applyCart=useCallback((next:CartLine[],validate:boolean)=>{
    if(validate){const error=cartStockError(next,sellable);if(error){setStockNotice(error);return false;}}
    cartRef.current=next;setLines(next);setStockNotice(null);setVoicePaymentSuggestion(null);return true;
  },[sellable]);
  const handlePick=useCallback((item:SellableItem)=>{
    applyCart(addStockLine(cartRef.current,item),true);
  },[applyCart]);

  const handleInc = useCallback((key: string) => {
    applyCart(cartRef.current.map(l=>l.sellable.key===key?{...l,quantity:l.quantity+1}:l),true);
  }, [applyCart]);

  const handleDec = useCallback((key: string) => {
    applyCart(cartRef.current.map(l=>l.sellable.key===key?{...l,quantity:l.quantity-1}:l).filter(l=>l.quantity>0),false);
  }, [applyCart]);

  const handleRemove = useCallback((key: string) => {
    applyCart(cartRef.current.filter(l=>l.sellable.key!==key),false);
  }, [applyCart]);

  const handleClear = useCallback(() => {
    applyCart([],false);
  }, [applyCart]);

  const openCheckout = useCallback(() => {
    if(lines.length===0||cartSubtotalPreviewMinor(lines)===null)return;
    const error=cartStockError(cartRef.current,sellable);if(error){setStockNotice(error);return;}
    setCartOpen(false);
    setCheckoutOpen(true);
  }, [lines,sellable]);

  const handleComplete = useCallback(() => {
    setVoiceCustomerId(null);
    setVoicePayment("UNSPECIFIED");
    setVoicePaymentSuggestion(null);
    cartRef.current=[];setLines([]);setStockNotice(null);
    setCheckoutOpen(false);
    setCartOpen(false);
    bump();refreshRecovery();
  }, [bump,refreshRecovery]);

  // Surface "in cart" quantities on product tiles.
  const cartQuantities = useMemo(() => {
    const m: Record<string, number> = {};
    for (const l of lines) m[l.sellable.key] = l.quantity;
    return m;
  }, [lines]);

  const totalMinor = useMemo(
    () => cartSubtotalPreviewMinor(lines),
    [lines],
  );
  const itemCount = useMemo(() => lines.reduce((sum, l) => sum + l.quantity, 0), [lines]);

  if (!session) return null;

  return (
    <div className={`tos-page${quickMode ? "" : " tos-page--standard-pos"}${cashOnly ? " tos-page--attendant-pos" : ""}`}>
      <header className="tos-page__head">
        <div className="tos-page__heading">
          <span className="tos-page__eyebrow">TradeOS · Point of sale</span>
          <h1 className="tos-page__title">Sell</h1>
          <p className="tos-page__subtitle">
            {quickMode ? "One screen, large food buttons, no customer form for walk-in cash sales."
              : "Tap products to build a cart. Prices and stock are verified at checkout."}
          </p>
        </div>
      </header>

      {cashOnly ? <PosAttendantCashShift /> : null}
      {stockNotice||cartStockError(lines,sellable)?<p role="alert" className="tos-callout">{stockNotice??cartStockError(lines,sellable)}</p>:null}

      <div role="group" aria-label="Selling mode"
        style={{display:"flex",gap:8,marginBottom:12,flexWrap:"wrap"}}>
        <button type="button" aria-pressed={!quickMode}
          onClick={()=>selectMode(false)}
          disabled={lines.length>0||checkoutOpen}
          style={{cursor:lines.length||checkoutOpen?"not-allowed":"pointer",padding:"10px 14px",fontWeight:800,
            borderRadius:10,border:"1px solid var(--tos-border,#cfd8e3)",
            background:!quickMode?"var(--tos-accent,#e0ac44)":"transparent",color:"inherit"}}>
          Standard POS
        </button>
        <button type="button" aria-pressed={quickMode}
          onClick={()=>selectMode(true)}
          disabled={lines.length>0||checkoutOpen}
          style={{cursor:lines.length||checkoutOpen?"not-allowed":"pointer",padding:"10px 14px",fontWeight:800,
            borderRadius:10,border:"1px solid var(--tos-border,#cfd8e3)",
            background:quickMode?"var(--tos-accent,#e0ac44)":"transparent",color:"inherit"}}>
          ⚡ Quick Serve · food & queues
        </button>
        {lines.length>0?<span style={{fontSize:12,alignSelf:"center",opacity:.75}}>
          Finish or clear this order to switch modes
        </span>:null}
      </div>

      {quickMode ? (
        <QuickServe
          key={session.businessId+":"+session.branchId}
          businessId={session.businessId}
          branchId={session.branchId}
          sellable={sellable}
          currencyCode={currencyCode}
          lines={lines}
          online={online}
          onPick={handlePick}
          onInc={handleInc}
          onDec={handleDec}
          onClear={handleClear}
          onCheckout={openCheckout}
        />
      ) : <div className="tos-pos">
        <ProductBrowser
          onSpeak={()=>setVoiceOpen(true)}
          items={sellable}
          currencyCode={currencyCode}
          onPick={handlePick}
          cartQuantities={cartQuantities}
        />
        <div className="tos-pos__cart-wrap" data-open={cartOpen}>
          <div className="tos-pos__cart-sheet-handle" aria-hidden="true" />
          <CartPanel
            lines={lines}
            currencyCode={currencyCode}
            onInc={handleInc}
            onDec={handleDec}
            onRemove={handleRemove}
            onClear={handleClear}
            onCheckout={openCheckout}
            online={online}
          />
        </div>
      </div>}

      {/* Mobile sticky charge bar — always visible total + charge. Hidden on desktop via CSS. */}
      {!quickMode ? <div className="tos-charge-bar" aria-label="Cart summary">
        <button
          type="button"
          className="tos-charge-bar__cart-btn"
          onClick={() => setCartOpen(true)}
          aria-label={`View cart, ${itemCount} item${itemCount === 1 ? "" : "s"}`}
        >
          <IconSell style={{ width: 20, height: 20 }} />
          Cart
          <span className="tos-charge-bar__count">{itemCount}</span>
        </button>
        <div className="tos-charge-bar__info">
          <span className="tos-charge-bar__total">{totalMinor===null?"—":formatMoney(totalMinor, currencyCode)}</span>
          <span className="tos-charge-bar__sub">
            {itemCount === 0 ? "Cart empty" : `${itemCount} item${itemCount === 1 ? "" : "s"}`}
          </span>
        </div>
        <Button
          variant="gold"
          className="tos-charge-bar__charge"
          onClick={openCheckout}
          disabled={lines.length === 0||totalMinor===null}
          icon={<IconSell className="tos-btn__icon" />}
        >
          Charge
        </Button>
      </div> : null}

      {/* Mobile cart sheet scrim. */}
      <div
        className="tos-pos__cart-scrim"
        data-open={cartOpen}
        onClick={() => setCartOpen(false)}
        aria-hidden="true"
      />

      {voiceOpen?<VoiceSaleAssistant
        sellable={sellable} customers={customers} currencyCode={currencyCode}
        onClose={()=>setVoiceOpen(false)}
        onApply={async(reviewed,customerId,payment,suggestion)=>{
          if(lines.length>0&&!await confirmAction(
            "You have items in your cart. Add the voice-selected items to this cart?")){
            return false;
          }
          const prior=cartRef.current;
          const next=[...prior];
            for(const line of reviewed){
              const index=next.findIndex(x=>x.sellable.key===line.sellable.key);
              if(index>=0){
                next[index]={...next[index]!,quantity:next[index]!.quantity+line.quantity};
              } else next.push(line);
            }
          if(!applyCart(next,true))return false;
          setVoiceCustomerId(customerId);
          setVoicePayment(payment);
          // Do not reuse a spoken amount for a cart that already contained
          // other products: the amount was dictated for a different total.
          setVoicePaymentSuggestion(prior.length===0?suggestion:null);
          setCartOpen(true);
          return true;
        }}
      />:null}
      <CheckoutSheet
        barTabsEnabled={businessContext?.business.id===session.businessId&&businessContext.business.businessType==="DRINKING_SPOT"&&["OWNER","ADMIN","MANAGER"].includes(role)}
        cashOnly={cashOnly}
        quickServe={quickMode}
        initialCustomerId={voiceCustomerId}
        initialPaymentMethod={voicePayment}
        initialVoicePaymentSuggestion={voicePaymentSuggestion}
        open={checkoutOpen}
        lines={lines}
        sellable={sellable}
        currencyCode={currencyCode}
        businessId={session.businessId}
        branchId={session.branchId}
        customers={customers}
        online={online}
        onClose={() => setCheckoutOpen(false)}
        onComplete={handleComplete}
      />
    </div>
  );
}
