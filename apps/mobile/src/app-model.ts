import {allowsNativeTab,type NativeTabSelection} from "./native-bar-tab-model";
import {mobilePriceReviewKey,verifyMobileQuote} from "./mobile-price-review";
import type { QueueState } from "@tradeos/client-core/sync-runtime";
import { MobileApiError, SessionExpiredError } from "./api-client";
import {
  MobileRuntimeError,
  MobileRuntimeBusyError,
  type MobileBootstrapState,
  type MobileCommerceSnapshot,
  type MobileReadyState,
  type MobileRuntime,
} from "./runtime";
import {
  addCartItem,
  cartStockError,
  validMobileCartPreview,
  removeCartLine,
  setCartQuantity as updateCartQuantity,
  type MobileCartLine,
  type MobileImmediatePaymentMethod,
  type MobileSellableItem,
} from "./pos-model";
import { QueueStorageCorruptError } from "./storage";

type AppRuntime = Pick<MobileRuntime, "bootstrap" | "login" | "flush" | "loadCommerce" | "createSale" | "logout" | "getQueueState" | "switchWorkspace">;

export type MobileAppPhase = "BOOTING" | "SIGNED_OUT" | "NEEDS_BUSINESS" | "READY" | "ERROR";

export type MobileWorkspaceView = "SELL" | "SYNC";
export type MobileSaleNotice = { tone: "success" | "pending" | "review"; message: string; completedSaleId?:string;completedSaleTotalMinor?:number;pendingElectronicSale?:{saleId:string;totalMinor:number} };

export type MobileAppSnapshot = {
  phase: MobileAppPhase;
  bootstrap: MobileBootstrapState | null;
  error: string | null;
  online: boolean | null;
  syncing: boolean;
  view: MobileWorkspaceView;
  commerce: MobileCommerceSnapshot | null;
  commerceLoading: boolean;
  cart: MobileCartLine[];
  paymentMethod: MobileImmediatePaymentMethod;
  tabIntent?: {scope:string;selection:NativeTabSelection} | undefined;
  checkoutBusy: boolean;
  saleNotice: MobileSaleNotice | null;
};

/** Shared UI/model gate: offline sales remain available, but a running
 * synchronization must finish before another sale can be captured. */
export function canSubmitMobileSale(state: MobileAppSnapshot): boolean {
  return state.phase==="READY"&&state.bootstrap?.status==="READY"&&
    state.cart.length>0&&(state.paymentMethod!=="ELECTRONIC"||state.online===true)&&!state.checkoutBusy&&!state.syncing&&validMobileCartPreview(state.cart)&&cartStockError(state.cart,state.commerce?.items)===null;
}

/** Bind the cart tender to the exact actor and workspace, not a screen's lifetime. */
export function nativeTabScope(state:MobileAppSnapshot):string{
 const b=state.bootstrap;
 return state.phase==="READY"&&b?.status==="READY"?JSON.stringify([b.user.id,b.business.id,b.branch.id,b.membership.staffId,b.membership.role,b.business.currencyCode]):"";
}
export function nativeTabIntentMatches(state:MobileAppSnapshot,tab?:NativeTabSelection):boolean{
 const intent=state.tabIntent,b=state.bootstrap;
 if(!intent)return !tab;
 if(!tab||b?.status!=="READY"||!nativeTabScope(state)||intent.scope!==nativeTabScope(state)||!allowsNativeTab(b.business.businessType,b.membership.role,state.online===true)||state.paymentMethod!=="CASH")return false;
 const s=intent.selection;
 return s.tabId===tab.tabId&&s.customerId===tab.customerId&&s.label===tab.label&&s.businessId===tab.businessId&&s.branchId===tab.branchId&&s.currencyCode===tab.currencyCode;
}

const emptyQueue: QueueState = { pending: 0, blocked: 0, failed: 0 };

export class MobileAppModel {
  private commerceGeneration=0;
  private sessionGeneration=0;
  private transitionBusy=false;
  private logoutPending=false;
  private sameScope(ready:MobileReadyState,generation:number):boolean{
    const active=this.state.bootstrap;
    return generation===this.sessionGeneration&&this.state.phase==="READY"&&active?.status==="READY"&&
      active.user.id===ready.user.id&&active.business.id===ready.business.id&&active.branch.id===ready.branch.id&&
      active.membership.staffId===ready.membership.staffId&&active.membership.role===ready.membership.role;
  }
  private state: MobileAppSnapshot = {
    phase: "BOOTING",
    bootstrap: null,
    error: null,
    online: null,
    syncing: false,
    view: "SELL",
    commerce: null,
    commerceLoading: false,
    cart: [],
    paymentMethod: "CASH",
    checkoutBusy: false,
    saleNotice: null,
  };

  constructor(private readonly runtime: AppRuntime) {}

  get snapshot(): MobileAppSnapshot {
    return { ...this.state };
  }

  async start(): Promise<MobileAppSnapshot> {
    if(this.transitionBusy||this.state.checkoutBusy||this.state.syncing)return this.snapshot;
    if(this.logoutPending)return this.logout();
    this.transitionBusy=true;++this.sessionGeneration;++this.commerceGeneration;
    this.state = { ...this.state, phase: "BOOTING", error: null, syncing: false };
    try {
      const next = this.applyBootstrap(await this.runtime.bootstrap());
      if (next.phase === "READY" && next.online !== null) return this.loadCommerce();
      return next;
    } catch (error) {
      // An unverified identity must never retain another workspace's draft.
      // Durable queued transactions belong to runtime storage, not this cart.
      const hadDraft=this.state.cart.length>0;
      this.state = { ...this.state, phase: "ERROR", bootstrap: null, commerce:null,commerceLoading:false,cart:[],tabIntent:undefined,paymentMethod:"CASH",saleNotice:null,
        error: safeMobileErrorMessage(error)+(hadDraft?" The unsubmitted cart was cleared because the workspace could not be verified. Check Sales and Sync before recording a replacement.":""), syncing: false };
      return this.snapshot;
    } finally {this.transitionBusy=false;}
  }

  async switchWorkspace(businessId:string,branchId:string):Promise<MobileAppSnapshot>{
    if(this.transitionBusy||this.state.phase!=="READY"||this.state.bootstrap?.status!=="READY"||this.state.online!==true||this.state.checkoutBusy||this.state.syncing||this.state.cart.length)
      throw new MobileRuntimeError("Connect online, finish the current cart and wait for synchronization before switching.");
    const previous=this.state.bootstrap;
    if(previous.business.id===businessId&&previous.branch.id===branchId)return this.snapshot;
    this.transitionBusy=true;++this.sessionGeneration;++this.commerceGeneration;
    this.state={...this.state,phase:"BOOTING",commerce:null,commerceLoading:false,error:null,saleNotice:null};
    try{
      const next=await this.runtime.switchWorkspace(businessId,branchId);
      this.state={...this.state,cart:[],tabIntent:undefined,paymentMethod:"CASH",view:"SELL",saleNotice:null};
      this.applyBootstrap(next);
      return this.loadCommerce();
    }catch(error){
      this.state={...this.state,phase:error instanceof SessionExpiredError?"ERROR":"READY",bootstrap:error instanceof SessionExpiredError?null:previous,commerce:null,commerceLoading:false,error:safeMobileErrorMessage(error)};
      throw error;
    } finally {this.transitionBusy=false;}
  }

  async login(identifier: string, password: string): Promise<MobileAppSnapshot> {
    if(this.logoutPending||this.transitionBusy||this.state.checkoutBusy||this.state.syncing||this.state.phase==="READY")return this.snapshot;
    this.transitionBusy=true;++this.sessionGeneration;++this.commerceGeneration;
    // Login is a new authentication boundary, even when the prior bootstrap
    // failed and no old identity remains available for comparison.
    this.state = { ...this.state, phase: "BOOTING",bootstrap:null,commerce:null,commerceLoading:false,cart:[],tabIntent:undefined,paymentMethod:"CASH",saleNotice:null,view:"SELL",error: null, syncing: false };
    try {
      const next = this.applyBootstrap(await this.runtime.login(identifier, password));
      if (next.phase === "READY" && next.online !== null) return this.loadCommerce();
      return next;
    } catch (error) {
      const queue = await this.safeQueueState();
      this.state = {
        ...this.state,
        phase: "SIGNED_OUT",
        bootstrap: { status: "SIGNED_OUT", queue },
        error: safeMobileErrorMessage(error),
        syncing: false,
      };
      return this.snapshot;
    } finally {this.transitionBusy=false;}
  }

  async loadCommerce(): Promise<MobileAppSnapshot> {
    if (this.state.phase !== "READY" || this.state.bootstrap?.status !== "READY") return this.snapshot;
    const generation=++this.commerceGeneration;
    this.state = { ...this.state, commerceLoading: true, error: null };
    try {
      const commerce = await this.runtime.loadCommerce(this.state.online === true);
      if(generation===this.commerceGeneration&&this.state.phase==="READY")this.state = { ...this.state, commerce, commerceLoading: false };
    } catch (error) {
      if(generation===this.commerceGeneration&&this.state.phase==="READY")this.state = { ...this.state, commerceLoading: false, error: safeMobileErrorMessage(error) };
    }
    return this.snapshot;
  }

  setView(view: MobileWorkspaceView): MobileAppSnapshot {
    this.state = { ...this.state, view };
    return this.snapshot;
  }

  addCart(item: MobileSellableItem): MobileAppSnapshot {
    if(this.transitionBusy||this.state.phase!=="READY"||this.state.checkoutBusy)return this.snapshot;
    try{const cart=addCartItem(this.state.cart,item);const error=cartStockError(cart,this.state.commerce?.items);if(error)throw Error(error);
      this.state={...this.state,cart,saleNotice:null,error:null};
    }catch(error){this.state={...this.state,error:error instanceof Error?error.message:"Stock limit reached."};}
    return this.snapshot;
  }

  setCartQuantity(key: string, quantity: number): MobileAppSnapshot {
    if(this.transitionBusy||this.state.phase!=="READY"||this.state.checkoutBusy)return this.snapshot;
    try{const cart=updateCartQuantity(this.state.cart,key,quantity);const previous=this.state.cart.find(l=>l.key===key);const error=cartStockError(cart,this.state.commerce?.items);
      if(previous&&quantity>previous.quantity&&error)throw Error(error);
      this.state={...this.state,cart,tabIntent:cart.length?this.state.tabIntent:undefined,saleNotice:null,error:null};
    }catch(error){this.state={...this.state,error:error instanceof Error?error.message:"Stock limit reached."};}
    return this.snapshot;
  }

  removeCart(key: string): MobileAppSnapshot {
    if(this.transitionBusy||this.state.phase!=="READY"||this.state.checkoutBusy)return this.snapshot;
    const cart=removeCartLine(this.state.cart,key);
    this.state = { ...this.state, cart, tabIntent:cart.length?this.state.tabIntent:undefined, saleNotice: null, error: null };
    return this.snapshot;
  }

  selectPaymentMethod(paymentMethod: MobileImmediatePaymentMethod): MobileAppSnapshot {
    if(this.transitionBusy||this.state.phase!=="READY"||this.state.checkoutBusy)return this.snapshot;
    this.state = { ...this.state, paymentMethod, tabIntent:undefined, saleNotice: null, error: null };
    return this.snapshot;
  }

  selectBarTab(tab:NativeTabSelection):MobileAppSnapshot{
    const b=this.state.bootstrap,scope=nativeTabScope(this.state);
    if(this.transitionBusy||!scope||b?.status!=="READY"||this.state.checkoutBusy||this.state.syncing||!this.state.cart.length||!allowsNativeTab(b.business.businessType,b.membership.role,this.state.online===true)||tab.businessId!==b.business.id||tab.branchId!==b.branch.id||tab.currencyCode!==b.business.currencyCode)return this.snapshot;
    this.state={...this.state,paymentMethod:"CASH",tabIntent:{scope,selection:{...tab}},saleNotice:null,error:null};
    return this.snapshot;
  }

  applyPosPriceReview(key:string,quote:unknown,tab?:NativeTabSelection):MobileAppSnapshot{
    if(this.transitionBusy||this.state.checkoutBusy||this.state.syncing||this.state.bootstrap?.status!=="READY"||!nativeTabIntentMatches(this.state,tab)||mobilePriceReviewKey(this.state,tab)!==key)return this.snapshot;
    const reviewed=verifyMobileQuote(quote,this.state.cart,this.state.bootstrap.branch.id,tab?.customerId??null);
    if(!reviewed||!reviewed.changed)return this.snapshot;
    this.state={...this.state,cart:reviewed.cart,saleNotice:null,error:null};
    return this.snapshot;
  }

  async checkout(tab?:NativeTabSelection): Promise<MobileAppSnapshot> {
    if (this.transitionBusy || !canSubmitMobileSale(this.state) || this.state.bootstrap?.status !== "READY") {
      return this.snapshot;
    }
    const currentReady = this.state.bootstrap;
    if(!nativeTabIntentMatches(this.state,tab)){this.state={...this.state,error:"The selected payment intent changed. Review the cart and choose the payment method explicitly."};return this.snapshot;}
    if(tab&&(!allowsNativeTab(currentReady.business.businessType,currentReady.membership.role,this.state.online===true)||this.state.paymentMethod!=="CASH"||tab.businessId!==currentReady.business.id||tab.branchId!==currentReady.branch.id||tab.currencyCode!==currentReady.business.currencyCode))return this.snapshot;
    const generation=this.sessionGeneration;
    const cart = this.state.cart;
    const paymentMethod = this.state.paymentMethod;
    this.state = { ...this.state, checkoutBusy: true, error: null, saleNotice: null };
    try {
      const result = await this.runtime.createSale(cart, paymentMethod, this.state.online === true,tab);
      if(!this.sameScope(currentReady,generation))return this.snapshot;
      const ready: MobileReadyState = { ...this.state.bootstrap as MobileReadyState, queue: result.queue };
      const confirmed=result.outcome==="SYNCED"&&typeof result.completedSaleId==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.completedSaleId)&&typeof result.completedSaleTotalMinor==="number"&&Number.isSafeInteger(result.completedSaleTotalMinor)&&result.completedSaleTotalMinor>=0;
      const electronic=result.pendingElectronicSale;
      const pendingElectronic=paymentMethod==="ELECTRONIC"&&result.outcome==="SYNCED"&&electronic&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(electronic.saleId)&&Number.isSafeInteger(electronic.totalMinor)&&electronic.totalMinor>0;
      const saleNotice: MobileSaleNotice = pendingElectronic
        ? {tone:"pending",message:"Awaiting provider payment. Open the original payment from Sales if you need to resume.",pendingElectronicSale:electronic!}
        : result.outcome === "SYNCED"
        ? confirmed
          ? {tone:"success",message:tab?"Tab credit sale confirmed. No payment collected.":"Completed sale confirmed by the server.",completedSaleId:result.completedSaleId!,completedSaleTotalMinor:result.completedSaleTotalMinor!}
          : {tone:"review",message:"Server acknowledged the sale request, but completion and final amount are not verified. Check sales history before collecting again or recording a replacement."}
        : result.outcome === "PENDING"
          ? { tone: "pending", message: "Sale saved on this device · pending sync." }
          : { tone: "review", message: `Sale saved · needs review${result.errorMessage ? `: ${result.errorMessage}` : "."}${tab?" Preserve the original receipt; contact your supervisor before another sale.":""}` };
      this.state = {
        ...this.state,
        bootstrap: ready,
        cart: [],
        tabIntent:undefined,
        paymentMethod:"CASH",
        checkoutBusy: false,
        saleNotice,
        error: null,
      };
    } catch (error) {
      if(this.sameScope(currentReady,generation))this.state = { ...this.state, checkoutBusy: false, error: safeMobileErrorMessage(error) };
    }
    return this.snapshot;
  }

  /** Reflect durable queue evidence without issuing a second write request. */
  async refreshQueueState():Promise<MobileAppSnapshot>{
    const current=this.state.bootstrap;
    if(this.state.phase!=="READY"||current?.status!=="READY")return this.snapshot;
    const generation=this.sessionGeneration;
    const queue=await this.runtime.getQueueState();
    if(generation===this.sessionGeneration&&this.state.phase==="READY"&&this.state.bootstrap?.status==="READY"&&this.state.bootstrap.membership.businessId===current.membership.businessId&&this.state.bootstrap.branch.id===current.branch.id&&this.state.bootstrap.user.id===current.user.id){
      this.state={...this.state,bootstrap:{...this.state.bootstrap,queue}};
    }
    return this.snapshot;
  }

  async sync(): Promise<MobileAppSnapshot> {
    if (this.transitionBusy||this.state.syncing||this.state.checkoutBusy||this.state.phase !== "READY" || this.state.bootstrap?.status !== "READY") return this.snapshot;
    const currentReady = this.state.bootstrap;
    const generation=this.sessionGeneration;
    this.state = { ...this.state, syncing: true, error: null };
    try {
      const summary = await this.runtime.flush(this.state.online === true);
      if(!this.sameScope(currentReady,generation))return this.snapshot;
      const ready: MobileReadyState = {
        ...this.state.bootstrap as MobileReadyState,
        queue: { pending: summary.pending, blocked: summary.blocked, failed: summary.failed },
      };
      this.state = { ...this.state, phase: "READY", bootstrap: ready, syncing: false };
    } catch (error) {
      if(this.sameScope(currentReady,generation))this.state = { ...this.state, error: safeMobileErrorMessage(error), syncing: false };
    }
    return this.snapshot;
  }

  async connectivityChanged(online: boolean): Promise<MobileAppSnapshot> {
    const previous = this.state.online;
    this.state = { ...this.state, online };
    if (this.state.phase !== "READY") return this.snapshot;
    if (previous === false && online) {
      await this.sync();
      if (this.state.view === "SELL") return this.loadCommerce();
      return this.snapshot;
    }
    if (previous === null && this.state.commerce === null) return this.loadCommerce();
    return this.snapshot;
  }

  async logout(): Promise<MobileAppSnapshot> {
    if(this.transitionBusy||this.state.checkoutBusy||this.state.syncing){
      this.state={...this.state,error:"Wait for the current transaction or synchronization before signing out."};
      return this.snapshot;
    }
    const previous=this.state;
    const previouslyPending=this.logoutPending;
    this.logoutPending=true;
    this.transitionBusy=true;++this.sessionGeneration;++this.commerceGeneration;
    this.state={...this.state,phase:"BOOTING",commerce:null,commerceLoading:false};
    try {
      await this.runtime.logout();
      this.logoutPending=false;
      const queue = await this.safeQueueState();
      this.state = {
        ...this.state,
        phase: "SIGNED_OUT",
        bootstrap: { status: "SIGNED_OUT", queue },
        error: null,
        syncing: false,
        view: "SELL",
        commerce: null,
        commerceLoading: false,
        cart: [],
        tabIntent:undefined,
        paymentMethod: "CASH",
        checkoutBusy: false,
        saleNotice: null,
      };
    } catch(error){
      if(error instanceof MobileRuntimeBusyError&&!previouslyPending){
        this.logoutPending=false;
        this.state={...previous,error:error.message,commerceLoading:false};
      }else{
        // Keep the UI closed and retry sign-out rather than restoring an
        // account whose local credentials could not be removed.
        this.state={...this.state,phase:"ERROR",bootstrap:null,commerce:null,
          commerceLoading:false,cart:[],tabIntent:undefined,saleNotice:null,syncing:false,
          checkoutBusy:false,error:"TradeOS could not verify local sign-out. Retry to finish signing out."};
      }
    } finally {this.transitionBusy=false;}
    return this.snapshot;
  }

  private applyBootstrap(bootstrap: MobileBootstrapState): MobileAppSnapshot {
    const old=this.state.bootstrap;
    if(bootstrap.status!=="READY"||old?.status!=="READY"||old.user.id!==bootstrap.user.id||old.business.id!==bootstrap.business.id||old.branch.id!==bootstrap.branch.id||old.membership.role!==bootstrap.membership.role||old.membership.staffId!==bootstrap.membership.staffId||old.business.currencyCode!==bootstrap.business.currencyCode){
      ++this.commerceGeneration;this.state={...this.state,commerce:null,commerceLoading:false,cart:[],tabIntent:undefined,paymentMethod:"CASH",saleNotice:null};
    }
    this.state = {
      ...this.state,
      phase: bootstrap.status,
      bootstrap,
      error: null,
      syncing: false,
    };
    return this.snapshot;
  }

  private async safeQueueState(): Promise<QueueState> {
    try {
      return await this.runtime.getQueueState();
    } catch {
      return emptyQueue;
    }
  }
}

export function safeMobileErrorMessage(error: unknown): string {
  if (error instanceof SessionExpiredError) return error.message;
  if (error instanceof QueueStorageCorruptError) return error.message;
  if (error instanceof MobileRuntimeError) return error.message;
  if (error instanceof MobileApiError) return error.message || "TradeOS could not complete the request.";
  return "TradeOS could not complete that action. Check your connection and try again.";
}