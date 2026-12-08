import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Banner } from "../components/Banner";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { EmptyState, LoadingRow } from "../components/EmptyState";
import { Icon } from "../components/icons";
import { Input } from "../components/Input";
import { colors, radius, spacing, touch, typography } from "../theme";
import {allowsNativeTab,verifyTabList,tabSelection,type Tab,type NativeTabSelection} from "../native-bar-tab-model";
import {mobilePriceReviewKey,verifyMobileQuote} from "../mobile-price-review";
import { canSubmitMobileSale,nativeTabIntentMatches,nativeTabScope } from "../app-model";
import type {
  MobileAppSnapshot,
  MobileSaleNotice,
} from "../app-model";
import type {
  MobileCartLine,
  MobileImmediatePaymentMethod,
  MobileSellableItem,
} from "../pos-model";
import { canAddPosItem, cartStockError, displayCartTotalMinor, validMobileCartPreview, filterSellableItems, visibleQuickServeGroups, QUICK_SERVE_PAGE_SIZE } from "../pos-model";
import {PdfDeliveryPanel} from "./PdfDeliveryPanel";
import type {MobileApiClient,MobileOwnCashShiftStatus} from "../api-client";
import {PosCashShiftPanel} from "./PosCashShiftPanel";
import { commerceFreshness, formatMoney, formatQuantity } from "../lib/format";

const PAYMENT_METHODS: ReadonlyArray<{ value: MobileImmediatePaymentMethod; label: string }> = [
  { value: "CASH", label: "Cash" },
  { value: "MOMO", label: "MoMo" },
  { value: "ELECTRONIC", label: "Electronic" },
];

const SALE_ROLES = new Set(["OWNER", "ADMIN", "MANAGER", "CASHIER", "POS_ATTENDANT", "SALES", "STAFF"]);

export type PosScreenProps = {
  snapshot: MobileAppSnapshot;
  receiptApi?:Pick<MobileApiClient,"downloadDocumentPdf">;
  pricingApi?:Pick<MobileApiClient,"getPosPriceQuote">;
  paymentApi?:Pick<MobileApiClient,"getPosElectronicReadiness">;
  tabApi?:Pick<MobileApiClient,"getPosBarTabs">;
  onApplyPriceReview:(key:string,quote:unknown,tab?:NativeTabSelection)=>void;
  search: string;
  onSearch: (value: string) => void;
  onRefresh: () => void;
  onAdd: (item: MobileSellableItem) => void;
  onQuantity: (key: string, quantity: number) => void;
  onRemove: (key: string) => void;
  onPayment: (method: MobileImmediatePaymentMethod) => void;
  onSelectTab:(tab:NativeTabSelection)=>void;
  onCheckout: (quickServe:boolean,reviewKey:string|null,quote:unknown,tab?:NativeTabSelection) => void;
  getOwnCashShift?: (businessId:string,branchId:string)=>Promise<MobileOwnCashShiftStatus>;
  onOwnCashShift?: (status:MobileOwnCashShiftStatus,countedMinor:number,note:string)=>Promise<void>;
};

export function PosScreen({
  snapshot,
  receiptApi,pricingApi,paymentApi,tabApi,onApplyPriceReview,
  search,
  onSearch,
  onRefresh,
  onAdd,
  onQuantity,
  onRemove,
  onPayment,
  onSelectTab,
  onCheckout,
  getOwnCashShift,
  onOwnCashShift,
 }: PosScreenProps) {
  const [quickServe,setQuickServe] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const cartOffset = useRef<number | null>(null);
  const reviewCart = () => { if (cartOffset.current !== null) scrollRef.current?.scrollTo({ y: cartOffset.current, animated: false }); };
  const [quickLimit,setQuickLimit]=useState(QUICK_SERVE_PAGE_SIZE);
  const catalogScope=snapshot.bootstrap?.status==="READY"?snapshot.bootstrap.business.id+":"+snapshot.bootstrap.branch.id:"";
  useEffect(()=>setQuickLimit(QUICK_SERVE_PAGE_SIZE),[search,catalogScope]);
  const attendantOnly = snapshot.bootstrap?.status === "READY" &&
    snapshot.bootstrap.membership.role === "POS_ATTENDANT";
  useEffect(() => {
    if (attendantOnly && snapshot.paymentMethod !== "CASH") onPayment("CASH");
  }, [attendantOnly, snapshot.paymentMethod, onPayment]);
  const [provider,setProvider]=useState<{key:string;provider:string;enabled:boolean}|null>(null);
  const paymentScope=snapshot.bootstrap?.status==="READY"?JSON.stringify([snapshot.bootstrap.user.id,snapshot.bootstrap.business.id,snapshot.bootstrap.branch.id,snapshot.bootstrap.business.currencyCode]):"";
  useEffect(()=>{
    const ready=snapshot.bootstrap;let active=true;setProvider(null);
    if(ready?.status==="READY"&&snapshot.online===true&&!attendantOnly&&paymentApi)void paymentApi.getPosElectronicReadiness(ready.user.id,ready.business.id,ready.business.currencyCode).then(r=>{if(active)setProvider({key:paymentScope,...r});}).catch(()=>{if(active)setProvider(null);});
    return()=>{active=false;};
  },[paymentApi,paymentScope,snapshot.online,attendantOnly]);
  const providerReady=provider?.key===paymentScope&&provider.enabled;
  const tabId=snapshot.tabIntent?.selection.tabId??"";
  const [tabSearch,setTabSearch]=useState(""),[tabLimit,setTabLimit]=useState(12);
  const [tabData,setTabData]=useState<{key:string;tabs:Tab[];hasMore:boolean}|null>(null);
  const [tabError,setTabError]=useState(false),[tabRetry,setTabRetry]=useState(0);
  const tabScope=nativeTabScope(snapshot);
  const tabAllowed=snapshot.bootstrap?.status==="READY"&&allowsNativeTab(snapshot.bootstrap.business.businessType,snapshot.bootstrap.membership.role,snapshot.online===true);
  useEffect(()=>{setTabSearch("");setTabLimit(12);},[tabScope]);
  useEffect(()=>{
    let active=true;setTabData(null);setTabError(false);
    const s=snapshot.bootstrap;
    if(tabAllowed&&tabApi&&s?.status==="READY"&&!quickServe){
      void tabApi.getPosBarTabs(s.user.id,s.business.id,s.branch.id).then(raw=>{
        const verified=verifyTabList(raw,{businessId:s.business.id,branchId:s.branch.id},s.business.currencyCode);
        if(active)setTabData({key:tabScope,...verified,tabs:verified.tabs.filter(t=>t.state==="OPEN")});
      }).catch(()=>{if(active)setTabError(true);});
    }
    return()=>{active=false;};
  },[tabApi,tabAllowed,tabScope,tabRetry,quickServe,snapshot.saleNotice]);
  const tabs=tabAllowed&&tabData?.key===tabScope?tabData.tabs:[];
  const selected=tabs.find(t=>t.tabId===tabId);
  const matchingTabs=tabs.filter(t=>t.label.toLowerCase().includes(tabSearch.trim().toLowerCase())||t.customerId.toLowerCase().startsWith(tabSearch.trim().toLowerCase()));
  const visibleTabs=matchingTabs.slice(0,tabLimit);
  const candidateTab=selected?tabSelection(selected):undefined;
  const activeTab=candidateTab&&nativeTabIntentMatches(snapshot,candidateTab)?candidateTab:undefined;
  const tabReady=!tabId||Boolean(activeTab&&tabAllowed&&!quickServe&&snapshot.paymentMethod==="CASH");
  const priceKey=tabReady?mobilePriceReviewKey(snapshot,activeTab):null;
  const [quoteRetry,setQuoteRetry]=useState(0);
  const [quote,setQuote]=useState<{key:string;attempt:number;raw:unknown;review:NonNullable<ReturnType<typeof verifyMobileQuote>>}|null>(null);
  const [quoteError,setQuoteError]=useState<{key:string;attempt:number}|null>(null);
  useEffect(()=>{
    const current=snapshot.bootstrap;
    if(!priceKey||!pricingApi||current?.status!=="READY")return;
    if(!SALE_ROLES.has(current.membership.role)||snapshot.checkoutBusy)return;
    let active=true;
    setQuote(null);setQuoteError(null);
    const timer=setTimeout(()=>{void pricingApi.getPosPriceQuote(current.user.id,current.business.id,current.branch.id,snapshot.cart.map(l=>({itemId:l.itemId,unitCode:l.unitCode,quantity:l.quantity})),activeTab?.customerId??null).then(raw=>{
      const review=verifyMobileQuote(raw,snapshot.cart,current.branch.id,activeTab?.customerId??null);
      if(!review)throw Error("Inconsistent pricing response");
      if(active)setQuote({key:priceKey,attempt:quoteRetry,raw,review});
    }).catch(()=>{if(active)setQuoteError({key:priceKey,attempt:quoteRetry});});},200);
    return()=>{active=false;clearTimeout(timer);};
  },[priceKey,pricingApi,quoteRetry,snapshot.checkoutBusy,activeTab?.customerId]);
  const activeQuote=priceKey&&quote?.key===priceKey&&quote.attempt===quoteRetry?quote:null;
  const quoteFailed=!!priceKey&&quoteError?.key===priceKey&&quoteError.attempt===quoteRetry;
  const reviewedPriceReady=tabReady&&(snapshot.online!==true||!!activeQuote&&!activeQuote.review.changed);
  if (snapshot.bootstrap?.status !== "READY") return null;
  const ready = snapshot.bootstrap;
  const currencyCode = ready.business.currencyCode;
  const canSell = SALE_ROLES.has(ready.membership.role);
  const items = snapshot.commerce?.items ?? [];
  const visibleItems = filterSellableItems(items, search);
  const quickCatalog=quickServe?visibleQuickServeGroups(visibleItems,quickLimit):null;
  const validPreview=snapshot.cart.length===0||validMobileCartPreview(snapshot.cart);
  const total = validPreview?displayCartTotalMinor(snapshot.cart):NaN;

  return (
    <View style={styles.page}>
    <ScrollView
      ref={scrollRef}
      style={styles.scroll}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >

      {receiptApi&&snapshot.saleNotice?.tone==="success"&&snapshot.saleNotice.completedSaleId&&snapshot.online===true?<Card padding="default">
        <Text style={styles.modeLabel}>Last completed sale</Text>
        {snapshot.saleNotice.completedSaleTotalMinor!==undefined?<Text style={styles.quickTotal}>{formatMoney(snapshot.saleNotice.completedSaleTotalMinor,currencyCode)}</Text>:null}
        <Text style={styles.sectionCopy}>Server-confirmed total</Text>
        <PdfDeliveryPanel key={ready.user.id+":"+ready.business.id+":"+ready.branch.id+":"+snapshot.saleNotice.completedSaleId} api={receiptApi} kind="receipt" businessId={ready.business.id} branchId={ready.branch.id} id={snapshot.saleNotice.completedSaleId} online={true} disabled={snapshot.checkoutBusy||snapshot.syncing}/>
      </Card>:null}
      {snapshot.online===true&&snapshot.cart.length>0&&canSell?<Card padding="default">
        <Text style={styles.modeLabel}>Price review</Text>
        {activeQuote?<><Text style={styles.sectionCopy}>{activeQuote.review.changed?"Prices changed since the catalog was loaded. Review the new amounts before collecting.":"Current server quote verified. Prices are checked again when the sale is recorded."}</Text>
          {activeQuote.review.changed?<>{activeQuote.review.cart.filter((l,i)=>l.priceMinor!==snapshot.cart[i]?.priceMinor).map(l=><Text key={l.key} style={styles.sectionCopy}>{l.name} · {l.unitLabel} · {formatMoney(l.priceMinor,currencyCode)}</Text>)}<Text style={styles.quickTotal}>{formatMoney(activeQuote.review.totalMinor,currencyCode)}</Text><Button variant="secondary" accessibilityLabel="Apply reviewed selling prices" disabled={snapshot.checkoutBusy||snapshot.syncing} onPress={()=>{if(priceKey)onApplyPriceReview(priceKey,activeQuote.raw,activeTab);}}>Apply reviewed prices</Button></>:null}
        </>:quoteFailed?<><Text style={styles.sectionCopy}>Current prices could not be verified. Refresh before collecting payment.</Text><Button variant="secondary" accessibilityLabel="Refresh current selling prices" onPress={()=>setQuoteRetry(n=>n+1)}>Refresh prices</Button></>:<Text style={styles.sectionCopy}>Verifying current prices…</Text>}
      </Card>:null}
      {snapshot.cart.length>0&&cartStockError(snapshot.cart,snapshot.commerce?.items)?<Banner tone="warning" title="Stock limit" message={cartStockError(snapshot.cart,snapshot.commerce?.items)!}/>:null}
      {!validPreview?<Banner tone="warning" title="Review cart" message="A price or quantity is invalid. Correct the cart before recording a sale."/>:null}
      <View style={styles.modeRow}>
        <Pressable accessibilityRole="button" accessibilityLabel="Standard POS mode"
          accessibilityState={{selected:!quickServe,disabled:snapshot.checkoutBusy}}
          disabled={snapshot.checkoutBusy}
          style={[styles.modeOption,!quickServe&&styles.modeActive]}
          onPress={()=>setQuickServe(false)}>
          <Text style={[styles.modeLabel,!quickServe&&styles.modeLabelActive]}>Standard POS</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Quick Serve food mode"
          accessibilityState={{selected:quickServe,disabled:snapshot.checkoutBusy}}
          disabled={snapshot.checkoutBusy}
          style={[styles.modeOption,quickServe&&styles.modeActive]}
          onPress={()=>{if(tabId){Alert.alert("Change to cash?","This cart is assigned to a bar tab. Choose Cash only if the customer is paying now.",[{text:"Keep tab",style:"cancel"},{text:"Use cash",onPress:()=>{onPayment("CASH");setQuickServe(true);}}]);return;}onPayment("CASH");setQuickServe(true);}}>
          <Text style={[styles.modeLabel,quickServe&&styles.modeLabelActive]}>Quick Serve</Text>
        </Pressable>
      </View>
      {attendantOnly&&getOwnCashShift&&onOwnCashShift?(
        <PosCashShiftPanel
          key={ready.membership.businessId+":"+ready.branch.id}
          businessId={ready.membership.businessId}
          branchId={ready.branch.id}
          currencyCode={currencyCode}
          online={snapshot.online===true}
          getStatus={getOwnCashShift}
          submit={onOwnCashShift}
        />
      ):null}
      {quickServe&&snapshot.saleNotice?<SaleNoticeBanner notice={snapshot.saleNotice}/>:null}
      <View style={styles.sectionHeader}>
        <View style={styles.flex}>
          <Text style={styles.sectionTitle}>{quickServe?"Portion prices":"Catalog"}</Text>
          <Text style={styles.sectionCopy}>{commerceFreshness(snapshot)}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Refresh catalog"
          accessibilityState={{disabled:snapshot.commerceLoading,busy:snapshot.commerceLoading}}
          disabled={snapshot.commerceLoading} onPress={onRefresh}
          style={({pressed})=>[styles.iconAction,pressed&&styles.quantityPressed]}>
          {snapshot.commerceLoading?<ActivityIndicator color={colors.midnight}/>:<Icon name="refresh" size={20} color={colors.midnight}/>}
        </Pressable>
      </View>

      {snapshot.commerce?.warning ? (
        <Banner tone="warning" message={snapshot.commerce.warning} title="Catalog notice" />
      ) : null}
      {snapshot.error ? <Banner tone="danger" message={snapshot.error} title="Action failed" /> : null}

      <Input
        label="Find an item"
        accessibilityLabel="Find an item"
        value={search}
        onChangeText={onSearch}
        placeholder="Search item, SKU or selling unit"
        autoCapitalize="none"
        autoCorrect={false}
        leftAdornment={<Icon name="search" size={16} color={colors.textSoft} />}
        returnKeyType="search"
        rightAdornment={search ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={()=>onSearch("")} style={styles.clearSearch}><Icon name="close" size={20} color={colors.textMuted}/></Pressable> : undefined}
      />

      {!snapshot.commerce && snapshot.commerceLoading ? (
        <Card padding="compact">
          <LoadingRow label="Loading this branch catalog…" hint="Pulling sellable items and stock." />
        </Card>
      ) : null}

      {snapshot.commerce && visibleItems.length === 0 ? (
        <Card padding="comfortable">
          <EmptyState
            kind="empty"
            icon="catalog"
            title="No matching sellable items"
            description="Try a different search, or refresh to pull the latest catalog from the server."
            actionLabel={search ? "Clear search" : undefined}
            onAction={search ? () => onSearch("") : undefined}
          />
        </Card>
      ) : null}

      {quickServe?(
        <View style={styles.quickFoodList} accessibilityLabel="Quick Serve food buttons">
          {quickCatalog?.groups.map(group=>(
            <Card key={group.itemId} padding="compact" style={styles.quickFoodCard}>
              <Text style={styles.quickFoodName}>{group.name}</Text>
              <View style={styles.quickPortions}>
                {group.options.map(item=>{
                  const outOfStock=item.trackStock&&item.availableStock!==null&&
                    item.availableStock<=0;
                  const selected=snapshot.cart.find(line=>line.key===item.key)?.quantity??0;
                  const disabled=!canAddPosItem(item,canSell,snapshot.checkoutBusy,true);
                  return <Pressable key={item.key} accessibilityRole="button"
                    accessibilityLabel={"Add "+item.name+", "+item.unitLabel+", "+
                      formatMoney(item.priceMinor,currencyCode)}
                    accessibilityState={{disabled}}
                    disabled={disabled}
                    onPress={()=>onAdd(item)}
                    style={({pressed})=>[styles.quickPortion,
                      pressed&&styles.quickPortionPressed,
                      disabled&&styles.quickDisabled]}>
                    <Text style={styles.quickPrice}>{formatMoney(item.priceMinor,currencyCode)}</Text>
                    <Text style={styles.quickUnit} numberOfLines={2}>{item.unitLabel}</Text>
                    {selected>0?<Text style={styles.quickSelected}>{selected} in cart</Text>:null}
                    {outOfStock?<Text style={styles.quickUnit}>No sellable stock · last known</Text>:null}
                  </Pressable>;
                })}
              </View>
            </Card>
          ))}
          {quickCatalog?.hasMore?<Button variant="secondary" fullWidth
            accessibilityLabel="Show more Quick Serve products"
            onPress={()=>setQuickLimit(limit=>limit+QUICK_SERVE_PAGE_SIZE)}>
            {`Show more · ${quickCatalog.groups.length} of ${quickCatalog.totalGroups}`}
          </Button>:null}
        </View>
      ):(
      <View style={styles.catalogList}>
        {visibleItems.map((item) => (
          <CatalogCard
            key={item.key}
            item={item}
            currencyCode={currencyCode}
            onAdd={() => onAdd(item)}
            disabled={!canAddPosItem(item,canSell,snapshot.checkoutBusy,false)}
          />
        ))}
      </View>
      )}

      <View style={styles.sectionHeader} onLayout={event=>{cartOffset.current=event.nativeEvent.layout.y;}}>
        <View style={styles.flex}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>Cart · {snapshot.cart.length}</Text>
        </View>
        {snapshot.cart.length > 0 ? (
          <Text style={styles.displayTotal}>{formatMoney(total, currencyCode)}</Text>
        ) : null}
      </View>

      {snapshot.cart.length === 0 ? (
        <Card padding="comfortable">
          <EmptyState
            kind="empty"
            icon="cart"
            title="Cart is empty"
            description="Tap + beside a catalog item to begin a sale."
          />
        </Card>
      ) : (
        <Card padding="none" variant="raised">
          {snapshot.cart.map((line, index) => (
            <CartRow
              key={line.key}
              line={line}
              currencyCode={currencyCode}
              isLast={index === snapshot.cart.length - 1}
              onQuantity={onQuantity}
              onRemove={onRemove}
              disabled={snapshot.checkoutBusy || !canSell}
            />
          ))}
          <View style={styles.totalRow}>
            <View style={styles.flex}>
              <Text style={styles.totalLabel}>Display total</Text>
              <Text style={styles.totalHint}>Server recalculates final price</Text>
            </View>
            <Text style={styles.totalValue}>{formatMoney(total, currencyCode)}</Text>
          </View>
        </Card>
      )}

      {!quickServe?<Card padding="default" style={styles.paymentCard}>
        <Text accessibilityRole="header" style={styles.paymentTitle}>Payment method</Text>
        <View style={styles.paymentGrid}>
          {PAYMENT_METHODS.filter(method=>!attendantOnly || method.value==="CASH").map((method) => {
            const active = !tabId&&snapshot.paymentMethod === method.value;
            return (
              <Pressable
                key={method.value}
                accessibilityRole="button"
                accessibilityLabel={`Select ${method.label} payment`}
                accessibilityState={{ selected: active, disabled: snapshot.checkoutBusy || !canSell }}
                disabled={snapshot.checkoutBusy || !canSell}
                onPress={() => {onPayment(method.value);}}
                style={({ pressed }) => [
                  styles.paymentChip,
                  active && styles.paymentChipActive,
                  pressed && styles.paymentChipPressed,
                ]}
              >
                <Text style={[styles.paymentChipText, active && styles.paymentChipTextActive]}>
                  {method.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {(tabAllowed||tabId)?<View style={{gap:8}}>
          <Text style={styles.paymentTitle}>Open bar tab</Text>
          <Text style={styles.sectionCopy}>Add items to the cart, then select an identified customer tab for full credit. No cash or electronic collection occurs.</Text>
          {tabError?<Banner tone="warning" title="Tabs unavailable" message="Refresh tab balances before checkout."/>:null}
          {tabId&&!tabReady?<Banner tone="warning" title="Selected tab unavailable" message="Refresh or explicitly choose a normal payment method. Do not repeat a pending sale."/>:null}
          {snapshot.tabIntent?<Text style={styles.sectionCopy}>Selected: {snapshot.tabIntent.selection.label} · Customer {snapshot.tabIntent.selection.customerId.slice(0,8)}</Text>:null}
          {tabs.length>12?<Input label="Find a tab" accessibilityLabel="Search open bar tabs" placeholder="Search tab label or customer reference" value={tabSearch} onChangeText={value=>{setTabSearch(value);setTabLimit(12);}}/>:null}
          {visibleTabs.map(t=><Pressable key={t.tabId} accessibilityRole="button" accessibilityState={{selected:tabId===t.tabId}} disabled={snapshot.checkoutBusy||snapshot.syncing||!snapshot.cart.length} style={[styles.paymentChip,tabId===t.tabId&&styles.paymentChipActive]} onPress={()=>onSelectTab(tabSelection(t))}>
            <Text style={[styles.paymentChipText,tabId===t.tabId&&styles.paymentChipTextActive]}>{t.label} · Customer {t.customerId.slice(0,8)}</Text><Text style={styles.sectionCopy}>Outstanding {formatMoney(t.openMinor,currencyCode)}</Text>
          </Pressable>)}
          {matchingTabs.length>tabLimit?<Button variant="secondary" accessibilityLabel="Show more bar tabs" onPress={()=>setTabLimit(n=>n+12)}>Show more tabs</Button>:null}
          {tabs.length>0&&matchingTabs.length===0?<Text style={styles.sectionCopy}>No matching tabs.</Text>:null}
          {tabData?.hasMore?<Text style={styles.sectionCopy}>Latest 100 tabs only. Use web tab management for older records.</Text>:null}
          {!tabs.length&&!tabError?<Text style={styles.sectionCopy}>{tabData?"No open tabs in this branch.":"Loading open tabs…"}</Text>:null}
          <Button variant="secondary" accessibilityLabel="Refresh open bar tabs" disabled={!tabAllowed||snapshot.checkoutBusy||snapshot.syncing} onPress={()=>setTabRetry(n=>n+1)}>Refresh tabs</Button>
        </View>:null}
        {snapshot.paymentMethod==="MOMO"?<Banner tone="info" title="Direct MoMo" message="The customer pays directly to your business MoMo wallet. Confirm the money is received before recording this sale."/>:null}
        {snapshot.paymentMethod==="ELECTRONIC"?<Banner tone={providerReady?"info":"warning"} title="Electronic payment" message={providerReady?"Hubtel will collect the customer’s phone number and network on its secure payment page. The customer approves on their phone. The sale stays unpaid until verified.":(provider?.key===paymentScope?provider.provider:"The selected provider")+" is not ready for live collection. Configure it in Payment & SMS integrations, or choose Cash or MoMo."}/>:null}
        {!canSell ? (
          <Banner
            tone="warning"
            message="Your role can browse this catalog but does not have permission to create sales."
            title="Role permission"
          />
        ) : null}

        {snapshot.saleNotice ? (
          <SaleNoticeBanner notice={snapshot.saleNotice} />
        ) : null}

        <Button
          variant="gold"
          fullWidth
          disabled={!canSell || !canSubmitMobileSale(snapshot)||!reviewedPriceReady||(snapshot.paymentMethod==="ELECTRONIC"&&!providerReady)||!tabReady}
          loading={snapshot.checkoutBusy}
          accessibilityLabel="Charge sale"
          onPress={()=>{
            const submit=()=>onCheckout(quickServe,priceKey,activeQuote?.raw,activeTab);
            if(tabId){if(!activeTab||!tabReady)return;Alert.alert("Confirm tab credit","Add "+formatMoney(total,currencyCode)+" to "+activeTab.label+"? No payment is collected.",[{text:"Cancel",style:"cancel"},{text:"Record tab sale",onPress:submit}]);return;}
            if(snapshot.paymentMethod==="MOMO")Alert.alert("Confirm MoMo received","Confirm the customer’s transfer of "+formatMoney(total,currencyCode)+" is in your business MoMo wallet.",[{text:"Cancel",style:"cancel"},{text:"Money received",onPress:submit}]);
            else submit();
          }}
        >
          {snapshot.checkoutBusy ? "Saving sale…" : snapshot.syncing ? "Synchronizing…" : tabId?`Add to tab · ${formatMoney(total,currencyCode)}`:snapshot.paymentMethod==="ELECTRONIC"?`Open payment · ${formatMoney(total,currencyCode)}`:snapshot.paymentMethod==="MOMO"?`Record MoMo · ${formatMoney(total,currencyCode)}`:`Charge · ${formatMoney(total, currencyCode)}`}
        </Button>

        <Text style={styles.checkoutHint}>
          {snapshot.syncing
            ? "Wait for synchronization to finish. Your current cart is preserved."
            : snapshot.online === false
            ? "Offline: the sale will be saved on this device and synchronized later."
            : "TradeOS saves locally first. If server pricing differs from the reviewed prices, the sale needs review instead of silent repricing."}
        </Text>
      </Card>:(
        <Text style={styles.quickPaymentHint}>
          Cash only. For MoMo or other payments, use Standard POS. Cached totals are estimates until confirmed.
        </Text>
      )}
    </ScrollView>
    {quickServe?(
      <View style={styles.quickSticky} accessibilityLabel="Quick Serve order total and cash collection">
        <View style={styles.quickStickyTotal}>
          <View style={styles.flex}><Text style={styles.quickTotalCaption}>{snapshot.online===true?(reviewedPriceReady?"Reviewed cash total":"Review prices before collecting"):"Estimated cash total"}</Text>
          <Text style={styles.quickTotal}>{reviewedPriceReady?formatMoney(total,currencyCode):"—"}</Text></View>
          {!reviewedPriceReady&&snapshot.online===true?<Button variant="secondary" accessibilityLabel="Review current prices" onPress={()=>scrollRef.current?.scrollTo({y:0,animated:false})}>Review prices</Button>:null}
          <Button variant="secondary" accessibilityLabel="Review current cart" disabled={!snapshot.cart.length} onPress={reviewCart}>Cart · {snapshot.cart.length}</Button>
        </View>
        <Button variant="gold" fullWidth
          disabled={!canSell||!canSubmitMobileSale(snapshot)||!reviewedPriceReady||
            snapshot.paymentMethod!=="CASH"||Boolean(tabId)}
          loading={snapshot.checkoutBusy}
          accessibilityLabel="Cash received, record this sale"
          onPress={()=>onCheckout(quickServe,priceKey,activeQuote?.raw)}>
          {snapshot.checkoutBusy?"Saving locally…":snapshot.syncing?"Synchronizing…":"Cash received · Record sale"}
        </Button>
        <Text style={styles.quickStickyNote}>
          {snapshot.syncing?"Wait for synchronization to finish. Your cart is preserved.":"Records locally first. Price changes require review; sync status is shown after each sale."}
        </Text>
      </View>
    ):snapshot.cart.length>0?(
      <View style={styles.quickSticky}>
        <View style={styles.quickStickyTotal}>
          <View style={styles.flex}><Text style={styles.quickTotalCaption}>Estimated total</Text><Text style={styles.quickTotal}>{formatMoney(total,currencyCode)}</Text></View>
          <Button variant="gold" accessibilityLabel="Review current cart" onPress={reviewCart}>Cart · {snapshot.cart.length}</Button>
        </View>
      </View>
    ):null}
    </View>
  );
}

function CatalogCard({
  item,
  currencyCode,
  onAdd,
  disabled,
}: {
  item: MobileSellableItem;
  currencyCode: string;
  onAdd: () => void;
  disabled: boolean;
}) {
  const stockText = item.trackStock
    ? item.availableStock === null
      ? "Stock not cached"
      : `${formatQuantity(item.availableStock)} ${item.stockUnitCode ?? "stock"} sellable · last known`
    : "No stock tracking";
  return (
    <Card padding="compact" style={styles.catalogCard}>
      <View style={styles.catalogMain}>
        <Text style={styles.catalogName}>{item.name}</Text>
        <Text style={styles.catalogMeta}>
          {item.sku ? `${item.sku} · ` : ""}{item.unitLabel}
        </Text>
        <Text style={styles.stockText}>{stockText}</Text>
      </View>
      <View style={styles.catalogAction}>
        <Text style={styles.catalogPrice}>
          {formatMoney(item.priceMinor, currencyCode)}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`Add ${item.name}, ${item.unitLabel} to cart`}
          accessibilityState={{disabled}} disabled={disabled} onPress={onAdd}
          style={({pressed})=>[styles.iconAction,styles.addAction,pressed&&styles.quantityPressed,disabled&&styles.quickDisabled]}>
          <Icon name="plus" size={22} color={colors.midnight}/>
        </Pressable>
      </View>
    </Card>
  );
}

function CartRow({
  line,
  currencyCode,
  isLast,
  onQuantity,
  onRemove,
  disabled,
}: {
  line: MobileCartLine;
  currencyCode: string;
  isLast: boolean;
  onQuantity: (key: string, quantity: number) => void;
  onRemove: (key: string) => void;
  disabled: boolean;
}) {
  const decrease = () =>
    line.quantity <= 1 ? onRemove(line.key) : onQuantity(line.key, line.quantity - 1);
  return (
    <View style={[styles.cartRow, isLast && styles.cartRowLast]}>
      <View style={styles.cartInfo}>
        <Text style={styles.cartName}>{line.name}</Text>
        <Text style={styles.cartMeta}>
          {line.unitLabel} · {formatMoney(line.priceMinor, currencyCode)}
        </Text>
      </View>
      <View style={styles.quantityControl}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Decrease ${line.name} quantity`}
          accessibilityState={{disabled}}
          disabled={disabled}
          onPress={decrease}
          style={({ pressed }) => [styles.quantityButton, pressed && styles.quantityPressed]}
        >
          <Text style={styles.quantityButtonText}>−</Text>
        </Pressable>
        <Text style={styles.quantityValue}>{formatQuantity(line.quantity)}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Increase ${line.name} quantity`}
          accessibilityState={{disabled}}
          disabled={disabled}
          onPress={() => onQuantity(line.key, line.quantity + 1)}
          style={({ pressed }) => [styles.quantityButton, pressed && styles.quantityPressed]}
        >
          <Text style={styles.quantityButtonText}>+</Text>
        </Pressable>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Remove ${line.name} from cart`}
        accessibilityState={{disabled}}
          disabled={disabled}
          onPress={() => onRemove(line.key)}
        style={({ pressed }) => [styles.removeButton, pressed && styles.removePressed]}
      >
        <Text style={styles.removeButtonText}>×</Text>
      </Pressable>
    </View>
  );
}

function SaleNoticeBanner({ notice }: { notice: MobileSaleNotice }) {
  const tone = notice.tone === "success" ? "success"
    : notice.tone === "pending" ? "warning"
    : "danger";
  return <Banner tone={tone} message={notice.message} title="Sale result" />;
}

const styles = StyleSheet.create({
  page: {flex:1,backgroundColor:colors.canvas},
  scroll: {flex:1},
  modeRow: {flexDirection:"row",gap:spacing.s2},
  modeOption: {flex:1,alignItems:"center",justifyContent:"center",
    borderRadius:radius.sm,borderWidth:1,borderColor:colors.border,
    backgroundColor:colors.surface,minHeight:touch.minTarget,paddingHorizontal:spacing.s2,paddingVertical:spacing.s2},
  modeActive: {backgroundColor:colors.midnight,borderColor:colors.midnight},
  modeLabel: {fontSize:typography.supporting,fontWeight:typography.weightBold,color:colors.textStrong,textAlign:"center"},
  iconAction: {width:touch.minTarget,height:touch.minTarget,borderRadius:radius.sm,borderWidth:1,borderColor:colors.border,backgroundColor:colors.surface,alignItems:"center",justifyContent:"center"},
  addAction: {backgroundColor:colors.goldSoft,borderColor:colors.goldBorder},
  clearSearch: {width:touch.iconTarget,height:touch.iconTarget,alignItems:"center",justifyContent:"center"},
  modeLabelActive: {color:colors.textInverse},
  quickFoodList: {gap:spacing.s2},
  quickFoodCard: {gap:spacing.s2},
  quickFoodName: {fontSize:typography.body,fontWeight:typography.weightBlack,
    color:colors.textStrong},
  quickPortions: {flexDirection:"row",flexWrap:"wrap",gap:spacing.s2},
  quickPortion: {flexGrow:1,flexBasis:100,minWidth:100,minHeight:touch.minTarget,
    borderWidth:1,borderColor:colors.border,borderRadius:radius.sm,
    backgroundColor:colors.surfaceSoft,alignItems:"flex-start",
    justifyContent:"center",padding:spacing.s2,gap:3},
  quickPortionPressed: {backgroundColor:colors.border},
  quickDisabled: {opacity:0.45},
  quickPrice: {fontSize:typography.body+2,fontWeight:typography.weightBlack,
    color:colors.textStrong},
  quickUnit: {fontSize:typography.meta,color:colors.textMuted},
  quickSelected: {fontSize:typography.meta,fontWeight:typography.weightBold,
    color:colors.goldStrong},
  quickPaymentHint: {fontSize:typography.meta,lineHeight:typography.metaLine,
    color:colors.textMuted},
  quickSticky: {backgroundColor:colors.surface,paddingHorizontal:spacing.s4,
    paddingVertical:spacing.s3,borderTopWidth:1,borderTopColor:colors.border,
    gap:spacing.s2},
  quickStickyTotal: {flexDirection:"row",justifyContent:"space-between",
    alignItems:"center",flexWrap:"wrap",gap:spacing.s2},
  quickTotalCaption: {fontSize:typography.supporting,color:colors.textMuted,
    fontWeight:typography.weightBold},
  quickTotal: {fontSize:typography.section,fontWeight:typography.weightBlack,
    color:colors.textStrong},
  quickStickyNote: {textAlign:"center",fontSize:typography.meta,
    color:colors.textMuted},
  content: {
    paddingTop: spacing.s3,
    flexGrow: 1,
    backgroundColor: colors.canvas,
    paddingHorizontal: spacing.s4,
    paddingBottom: spacing.s4,
    gap: spacing.s3,
  },
  flex: { flex: 1, minWidth: 0 },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    gap: spacing.s3,
  },
  sectionTitle: {
    color: colors.textStrong,
    fontSize: typography.section,
    fontWeight: typography.weightBlack,
    lineHeight: typography.sectionLine,
    marginTop: 2,
  },
  sectionCopy: {
    color: colors.textMuted,
    fontSize: typography.meta,
    lineHeight: typography.metaLine,
    marginTop: 2,
  },
  catalogList: {
    gap: spacing.s2 + 2,
  },
  catalogCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.s3,
  },
  catalogMain: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  catalogName: {
    color: colors.textStrong,
    fontSize: typography.supporting,
    fontWeight: typography.weightBlack,
  },
  catalogMeta: {
    color: colors.textMuted,
    fontSize: typography.meta,
    lineHeight: typography.metaLine,
  },
  stockText: {
    color: colors.textSoft,
    fontSize: typography.meta,
    lineHeight: typography.metaLine,
    fontWeight: typography.weightBold,
  },
  catalogAction: {
    maxWidth: "45%",
    alignItems: "flex-end",
    gap: spacing.s2,
  },
  catalogPrice: {
    textAlign: "right",
    color: colors.textStrong,
    fontSize: typography.supporting,
    fontWeight: typography.weightBlack,
  },
  displayTotal: {
    color: colors.textStrong,
    fontSize: typography.body,
    fontWeight: typography.weightBlack,
  },
  cartRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: spacing.s2 + 2,
    padding: spacing.s3,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  cartRowLast: {
    borderBottomWidth: 0,
  },
  cartInfo: {
    flex: 1,
    flexBasis: 120,
    minWidth: 100,
    gap: 2,
  },
  cartName: {
    color: colors.textStrong,
    fontSize: typography.supporting,
    fontWeight: typography.weightBlack,
  },
  cartMeta: {
    color: colors.textMuted,
    fontSize: typography.meta,
    lineHeight: typography.metaLine,
  },
  quantityControl: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.s1 + 2,
  },
  quantityButton: {
    width: touch.iconTarget,
    height: touch.iconTarget,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceSoft,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  quantityPressed: {
    backgroundColor: colors.border,
  },
  quantityButtonText: {
    color: colors.textStrong,
    fontSize: typography.body + 1,
    fontWeight: typography.weightBlack,
  },
  quantityValue: {
    minWidth: 30,
    textAlign: "center",
    color: colors.textStrong,
    fontSize: typography.supporting,
    fontWeight: typography.weightBlack,
  },
  removeButton: {
    width: touch.iconTarget,
    height: touch.iconTarget,
    borderRadius: radius.sm,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  removePressed: {
    backgroundColor: colors.dangerBorder,
  },
  removeButtonText: {
    color: colors.danger,
    fontSize: typography.body,
    fontWeight: typography.weightBlack,
  },
  totalRow: {
    flexDirection: "row",
    gap: spacing.s3,
    alignItems: "center",
    padding: spacing.s4,
    backgroundColor: colors.surfaceSoft,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  totalLabel: {
    color: colors.textStrong,
    fontSize: typography.supporting,
    fontWeight: typography.weightBlack,
  },
  totalHint: {
    color: colors.textMuted,
    fontSize: typography.meta,
    marginTop: 2,
  },
  totalValue: {
    color: colors.textStrong,
    fontSize: typography.body + 2,
    fontWeight: typography.weightBlack,
    letterSpacing: -0.2,
  },
  paymentCard: {
    gap: spacing.s3,
  },
  paymentTitle: {
    color: colors.textStrong,
    fontSize: typography.body,
    fontWeight: typography.weightBlack,
  },
  paymentGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.s2,
  },
  paymentChip: {
    minHeight: touch.minTarget,
    minWidth: 72,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.s3,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surface,
  },
  paymentChipActive: {
    backgroundColor: colors.midnight,
    borderColor: colors.midnight,
  },
  paymentChipPressed: {
    opacity: 0.7,
  },
  paymentChipText: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontWeight: typography.weightBold,
  },
  paymentChipTextActive: {
    color: colors.textInverse,
  },
  checkoutHint: {
    color: colors.textMuted,
    fontSize: typography.meta,
    lineHeight: typography.metaLine,
    textAlign: "center",
  },
});
