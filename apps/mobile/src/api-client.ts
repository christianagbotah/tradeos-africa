import {parsePosElectronicReadiness,parsePosHostedCheckout,collectiblePosSale,type PosElectronicReadiness} from "./pos-electronic-payment";
import {parseDeviceReceiptEvidence,type DeviceReceiptEvidenceResponse} from "@tradeos/contracts";
import {NativeSessionFence} from "@tradeos/client-core/session-fence";
import {readVerifiedPdfBytes,validPdfScope} from "./pdf-delivery";
import type {PaymentVault,PaymentConnection,GatewayOptions,ProviderEnvironment,ProviderAction,SmsVault,SmsProvider,SmsConnection,HubtelSmsTestResponse} from "./provider-workspace";
import type { SyncPushRequest, SyncResponse } from "@tradeos/client-core/sync-runtime";
import type { BusinessEntitlementOverview, MerchantBillingOverview, PurchaseReturnTotals, AccountObligationKind, AccountObligationOverview, InventoryIntelligenceReport, SyncReviewResponse, MerchantAutomationView, MerchantAutomationConfigUpdate, MerchantAutomationRun, BusinessActionItem, BusinessActionListResponse, BusinessActionState, BusinessReviewOutcome, BusinessActionExplanation, BusinessBriefing, BusinessBriefingRange, BusinessNotificationsResponse, BusinessNotificationKind, BusinessQuestionResponse, CustomerCreateInput, CustomerUpdateInput, StaffDirectoryItem, CreateStaffRequest, UpdateStaffRequest, StaffInvitationResponse, FinancialSummaryReport, CreditAgingReport, CashForecastResponse } from "@tradeos/contracts";
import { type MobileSessionTokens, MobilePersistence } from "./storage";

export type MobilePlatform = "ANDROID" | "IOS";

export type MobileUser = {
  id: string;
  displayName: string;
  email: string | null;
  phoneE164: string | null;
};

export type MobileMembership = {
  id: string;
  businessId: string;
  businessName: string;
  businessType: string;
  businessStatus: string;
  role: string;
  staffId: string | null;
};

export type MobileMe = {
  user: MobileUser;
  client: { platform: string; deviceKey: string; appVersion: string };
  memberships: MobileMembership[];
};

export type MobileContactProfile={email?:string|null;phone?:string|null;addressLine1?:string|null;addressLine2?:string|null;city?:string|null;region?:string|null;postalCode?:string|null};
export type MobileBusinessProfile=MobileContactProfile&{id:string;name:string;legalName?:string|null;businessType:string;registrationNumber?:string|null;taxId?:string|null;countryCode:string;currencyCode:string;timezone:string;status:string;logoUrl?:string|null};
export type MobileBranch=MobileContactProfile&{id:string;name:string;code:string;timezone:string;active:boolean;updatedAt?:string};
export type MobileBusinessContext={business:MobileBusinessProfile;membership:{role:string;staffId:string|null};branches:MobileBranch[]};
export type MobileBusinessPatch=Partial<Pick<MobileBusinessProfile,"name"|"legalName"|"businessType"|"registrationNumber"|"taxId"|"email"|"phone"|"addressLine1"|"addressLine2"|"city"|"region"|"postalCode"|"timezone">>;
export type MobileBranchPatch=MobileContactProfile&{name?:string;timezone?:string;code?:string};


export type MobileCatalogUnit = {
  code: string;
  label: string;
  canPurchase: boolean;
  canSell: boolean;
  canStock: boolean;
  defaultSalePriceMinor: number | null;
};

export type MobileCatalogItem = {
  id: string;
  businessId: string;
  sku: string | null;
  name: string;
  kind: "PRODUCT" | "SERVICE" | "PREPARED_PRODUCT";
  stockUnitCode: string | null;
  trackStock: boolean;
  taxCategory: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  units: MobileCatalogUnit[];
  conversions: Array<{ fromUnitCode: string; toUnitCode: string; factor: number }>;
};

export type MobileCatalogDraft=Pick<MobileCatalogItem,"name"|"sku"|"kind"|"trackStock"|"stockUnitCode"|"units"|"conversions">;
export type MobileCatalogPatch=Partial<Pick<MobileCatalogItem,"name"|"sku"|"units"|"active">>&{expectedUpdatedAt:string};
export type MobileInventoryDetail={item:Omit<MobileInventoryItem,"latestStockUnitCostMinor">&{active:boolean};movements:Array<{id:string;stockUnitCode:string;quantityDelta:number;location:string;reason:string;actorName:string|null;occurredAt:string}>};
export type CommercialEmailDelivery={id:string;documentId:string;clientRequestId:string;recipientEmail:string;pdfSha256:string;status:"PREPARED"|"QUEUED"|"SENDING"|"ACCEPTED"|"REVIEW_REQUIRED"|"CANCELLED";deliveryConfirmed:false;createdAt:string};
export type CommercialEmailSession={
 list():Promise<{deliveries:CommercialEmailDelivery[];senderReady:boolean;deliveryConfirmed:false}>;
 prepare(clientRequestId:string,recipientEmail:string):Promise<{delivery:CommercialEmailDelivery}>;
 preview(deliveryId:string):Promise<Uint8Array>;
 authorize(deliveryId:string,recipientEmail:string,pdfSha256:string):Promise<{delivery:CommercialEmailDelivery}>;
 cancel(deliveryId:string):Promise<{delivery:CommercialEmailDelivery}>;
 assertCurrent():Promise<void>;
};
export type MobileDocumentKind="QUOTATION"|"PROFORMA";
export type MobileDocumentSummary={id:string;businessId:string;branchId:string;documentNumber:string;kind:MobileDocumentKind;status:"DRAFT"|"ISSUED"|"CANCELLED";customerId:string|null;customerName:string;customerPhone:string|null;customerEmail:string|null;currencyCode:string;notes:string;totalMinor:number;expiresAt:string|null;updatedAt:string};
export type MobileDocument=MobileDocumentSummary&{companyLogoUrl?:string|null;lines:Array<{id:string;itemId:string;itemName:string;saleUnitCode:string;quantity:number;unitNetMinor:number;lineTotalMinor:number}>};
export type MobileDocumentInput={businessId:string;branchId:string;clientRequestId:string;kind:MobileDocumentKind;customerId?:string;customerName:string;customerPhone:string;customerEmail:string;notes:string;expiresAt?:string;lines:Array<{itemId:string;saleUnitCode:string;quantity:number}>};
export type MobileSupplier={id:string;name:string;phone:string|null;email:string|null;address:string|null;paymentTermsDays:number;active:boolean;balanceMinor:number;updatedAt:string};
export type MobileSupplierCurrencyTotal={currencyCode:string;balanceMinor:number;ledgerCount:number;openMinor:number;obligationCount:number};
export type MobileSupplierDetail={businessId?:string;supplier:MobileSupplier;currencyTotals?:MobileSupplierCurrencyTotal[];obligations:Array<{id:string;purchaseId:string;branchId?:string;currencyCode?:string;originalMinor:number;openMinor:number;dueAt:string}>;ledger:Array<{id:string;branchId?:string;currencyCode:string;balanceDeltaMinor:number;method:string;sourceType:string;occurredAt:string}>};
export type MobileSupplierInput={name:string;phone:string|null;email:string|null;address:string|null;paymentTermsDays?:number};
export type MobilePurchase={id:string;supplierId:string;supplierName:string;supplierReference:string|null;totalMinor:number;currencyCode:string;settlementMethod:string;receivedAt:string|null};
export type MobilePurchaseDetail={returnTotals?:PurchaseReturnTotals|null;purchase:MobilePurchase&{businessId:string;branchId:string};returns?:Array<{id:string;supplierRecoveryMinor:number;inventoryValueRemovedMinor:number;purchasePriceVarianceMinor:number}>;lines:Array<{id:string;itemName:string;purchaseQuantity:number;purchaseUnitCode:string;stockQuantity:number;stockUnitCode:string;unitCostMinor:number;lineCostMinor:number;returnedQuantity:number}>};
export type MobilePurchaseOrderSummary={id:string;businessId:string;branchId:string;supplierId:string;supplierName:string;orderNumber:string;status:"DRAFT"|"ISSUED"|"CANCELLED";currencyCode:string;totalMinor:number;notes:string;expectedDeliveryDate:string|null;updatedAt:string};
export type MobilePurchaseOrder=MobilePurchaseOrderSummary&{fulfillmentStatus:"NOT_RECEIVED"|"PARTIAL"|"RECEIVED";canReceive:boolean;receivedTotalMinor:number;priceVarianceMinor:number;receiptCount?:number;lines:Array<{id:string;itemId:string;itemName:string;purchaseUnitCode:string;purchaseUnitLabel:string;quantity:number;remainingQuantity:number;receivedQuantity:number;unitCostMinor:number;lineTotalMinor:number}>;receipts:Array<{id:string;receivedAt:string;totalMinor:number;settlementMethod:string}>};
export type MobilePurchaseOrderInput={businessId:string;branchId:string;clientRequestId:string;supplierId:string;notes:string;expectedDeliveryDate?:string;lines:Array<{itemId:string;purchaseUnitCode:string;quantity:number;unitCostMinor:number}>};
export type MobileTreasuryAccount=MobileMoneyAccount&{kind:string;balanceMinor:number;allowNegative:boolean;provider:string|null;referenceLabel:string|null;updatedAt:string};
export type MobileReconciliation={id:string;branchId:string;moneyAccountId:string;accountName:string;type:"CASH_COUNT"|"STATEMENT";periodStart:string;periodEnd:string;expectedBalanceMinor:number;observedBalanceMinor:number;differenceMinor:number;status:"MATCHED"|"VARIANCE"|"RESOLVED";note:string|null;occurredAt:string;resolutionNote:string|null};
export type MobileAccountDraft={name:string;method:CustomerPaymentMethod;kind:"CASH_DRAWER"|"MOMO_WALLET"|"CARD_CLEARING"|"BANK_ACCOUNT"|"OTHER";provider:string|null;referenceLabel:string|null;allowNegative:boolean;branchId:string|null;currencyCode:string};
export type MobileExpenseCategory={id:string;name:string;active:boolean;system:boolean;updatedAt:string};
export type MobileCashbookEntry={id:string;moneyAccountId:string;branchId:string;currencyCode:string;method:string;amountDeltaMinor:number;entryType:string;occurredAt:string};
export type MobileExpense={id:string;branchId:string;moneyAccountId:string;currencyCode:string;amountMinor:number;categoryName:string;description:string|null;payee:string|null;method:string;status:string;occurredAt:string};
export type MobileCashbook={entries:MobileCashbookEntry[];summary:{inflowMinor:number;outflowMinor:number;netMinor:number};totals:Array<{currencyCode:string;method:string;balanceMinor:number;inflowMinor:number;outflowMinor:number}>};
export type MobileCatalogResponse = { items: MobileCatalogItem[] };

export type MobileInventoryItem = {
  id: string;
  sku: string | null;
  name: string;
  stockUnitCode: string;
  available: number;
  reservedForPickup?:number;
  sellableAvailable?:number;
  quarantine: number;
  damaged: number;
  waste: number;
  inventoryValueMinor: number;
  averageStockUnitCostMinor: number | null;
  latestStockUnitCostMinor: number | null;
};

export type MobileInventoryResponse = { items: MobileInventoryItem[] };

export type CustomerPaymentMethod="CASH"|"MOMO"|"CARD"|"BANK"|"OTHER";
export type MobileMoneyAccount={id:string;businessId:string;branchId:string|null;name:string;method:string;currencyCode:string;active:boolean};
export type MobileMoneyDefault={branchId:string;method:string;moneyAccountId:string;updatedAt?:string};
export type MobileCustomer={
  id:string;name:string;phone:string|null;email:string|null;active:boolean;
  balanceMinor:number;creditEnabled:boolean;creditLimitMinor:number|null;availableCreditMinor:number|null;
  creditTermsDays:number;createdAt:string;updatedAt:string;
};
export type MobileCustomerDetail={
  customer:MobileCustomer;
  obligations:Array<{id:string;saleId:string;originalMinor:number;openMinor:number;issuedAt:string;dueAt:string}>;
  ledger:Array<{id:string;branchId:string;currencyCode:string;entryType:string;balanceDeltaMinor:number;occurredAt:string}>;
};
export type MobileSaleSummary={
  id:string; status:string; currencyCode:string; totalMinor:number;
  refundTotalMinor:number; refundSettledMinor:number; refundPendingMinor:number; refundFailedMinor:number;
  createdAt:string; completedAt:string|null;
  customer:{name:string|null;phone:string|null}|null; cashierName:string|null;
  payments:Array<{method:string;amountMinor:number;status:string}>;
};
export type MobileSaleDetail={
  reversalAmountGuard?:boolean;
  id:string;businessId:string;branchId:string;status:string;currencyCode:string;totalMinor:number;
  completedAt:string|null;createdAt:string;
  customer:{id:string;name:string|null;phone:string|null}|null;cashierName:string|null;
  lines:Array<{id:string;itemName:string;itemKind?:"PRODUCT"|"SERVICE"|"PREPARED_PRODUCT";quantity:number;saleUnitCode:string;unitNetMinor:number;unitTaxMinor?:number;lineTotalMinor:number;quantityReturned:number;quantityReturnable?:number;returnAmountBasis?:import("@tradeos/contracts").ReturnAmountBasis}>;
  payments:Array<{id:string;method:string;amountMinor:number;status:string;refundedMinor:number}>;
};


/** Restricted POS attendant view from /v1/operations/current.
 * Only own CASH is present; no business-day balances or other staff details.
 */
export type MobileOperationBalance={method:string;openingCountedMinor:number;movementMinor:number;expectedClosingMinor:number;closingCountedMinor:number|null;varianceMinor:number|null};
export type MobileOperationInterval={id:string;businessId:string;branchId:string;currencyCode:string;status:"OPEN"|"CLOSED";openedAt:string;closedAt:string|null;note:string|null;openedByStaffId:string;closedByStaffId:string|null;balances:MobileOperationBalance[];businessDate?:string;staffId?:string;operatingDayId?:string};
export type MobileOperationsCurrent={operatingDay:MobileOperationInterval|null;shift:MobileOperationInterval|null;openShiftCount:number};
export type MobileShiftPolicy={required:boolean;revision:string|null;changedAt:string|null};
export type MobileOwnCashShiftStatus = {
  operatingDay: { id:string; status:"OPEN"|"CLOSED"; openedAt:string } | null;
  shift: { id:string; status:"OPEN"|"CLOSED"; openedAt:string;
    balances:readonly {method:"CASH";openingCountedMinor:number;
      movementMinor:number;expectedClosingMinor:number}[];
  } | null;
  openShiftCount:number;
};

export type MobileApiClientOptions = {
  baseUrl: string;
  persistence: MobilePersistence;
  fetchImpl?: typeof fetch;
  platform: MobilePlatform;
  appVersion: string;
};

type ApiErrorPayload = { error?: string; message?: string; stockChanges?:unknown };
type SessionResponse = { session?: MobileSessionTokens };

export class MobileApiError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly code: string,
    readonly stockChanges:MarketplaceStockChange[] = [],
  ) {
    super(message);
    this.name = "MobileApiError";
  }
}

export class SessionExpiredError extends MobileApiError {
  constructor(message = "Your TradeOS session has expired. Please sign in again.") {
    super(message, 401, "SESSION_EXPIRED");
    this.name = "SessionExpiredError";
  }
}

import {parseMarketplaceStockChanges,type MarketplaceStockChange,type MarketplaceSearchResponse,type MarketplaceDetailResponse,type PickupRequestInput,type PickupRequestList,type PickupRequestResponse,type PickupRequestSummary} from "@tradeos/contracts";

export class MobileApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sessionFence:NativeSessionFence<MobileSessionTokens>;

  constructor(private readonly options: MobileApiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sessionFence=new NativeSessionFence({load:()=>this.options.persistence.loadSession(),save:tokens=>this.options.persistence.saveSession(tokens),clear:()=>this.options.persistence.clearSession()},()=>new SessionExpiredError());
  }

  async login(identifier: string, password: string): Promise<MobileUser> {
    return this.sessionFence.transition(async()=>{
    await this.options.persistence.clearSession();
    const deviceKey = await this.options.persistence.getOrCreateDeviceKey();
    const response = await this.fetchImpl(`${this.baseUrl}/v1/auth/login`, {
      method: "POST",redirect:"error",cache:"no-store",credentials:"omit",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        identifier: identifier.trim(),
        password,
        platform: this.options.platform,
        deviceKey,
        appVersion: this.options.appVersion,
      }),
    });
    const payload = await readJson<{ user?: MobileUser; session?: MobileSessionTokens } & ApiErrorPayload>(response);
    if (!response.ok) throw apiError(response.status, payload);
    if (!payload.user || !isSessionTokens(payload.session)) {
      throw new MobileApiError("Authentication service returned an invalid session.", 502, "INVALID_AUTH_RESPONSE");
    }
    await this.options.persistence.saveSession(payload.session);
    return {value:payload.user,activate:true};
    });
  }

  // Anonymous consumer browsing never loads or forwards a merchant session.
  async searchPublicStorefronts(input:{search?:string;locality?:string;category?:string;after?:string}):Promise<MarketplaceSearchResponse>{
    const q=new URLSearchParams();
    for(const [key,value] of Object.entries(input))if(value?.trim())q.set(key,value.trim());
    return this.publicMarketplaceJson("/v1/marketplace/storefronts?"+q.toString());
  }
  getPublicStorefront(id:string):Promise<MarketplaceDetailResponse>{
    return this.publicMarketplaceJson("/v1/marketplace/storefronts/"+encodeURIComponent(id));
  }
  private async publicMarketplaceJson<T>(path:string):Promise<T>{
    const response=await this.fetchImpl(this.baseUrl+path,{method:"GET",credentials:"omit",headers:{"Accept":"application/json"}});
    const body=await readJson<T&ApiErrorPayload>(response);
    if(!response.ok)throw apiError(response.status,body);
    return body;
  }

  deliveryRoster(userId:string,businessId:string,branchId:string):Promise<import("@tradeos/contracts").DeliveryRosterResponse>{
    return this.customerScopedJson(userId,"/v1/marketplace/delivery/roster?"+new URLSearchParams({businessId,branchId}),{method:"GET"});
  }
  deliveryStaff(userId:string,businessId:string):Promise<{staff:StaffDirectoryItem[]}>{
    return this.customerScopedJson(userId,"/v1/staff?"+new URLSearchParams({businessId}),{method:"GET"});
  }
  saveDeliveryRider(userId:string,businessId:string,branchId:string,staffId:string,input:{expectedRevision:number;vehicleType:import("@tradeos/contracts").DeliveryVehicleType;serviceArea:string;enabled:boolean}):Promise<import("@tradeos/contracts").DeliveryRiderResponse>{
    return this.customerScopedJson(userId,"/v1/marketplace/delivery/roster/"+encodeURIComponent(staffId)+"?"+new URLSearchParams({businessId,branchId}),{method:"PUT",body:JSON.stringify(input)});
  }
  myDeliveryProfile(userId:string,businessId:string,branchId:string):Promise<import("@tradeos/contracts").DeliveryRiderResponse>{
    return this.customerScopedJson(userId,"/v1/marketplace/delivery/me?"+new URLSearchParams({businessId,branchId}),{method:"GET"});
  }
  setDeliveryAvailability(userId:string,businessId:string,branchId:string,expectedRevision:number,availability:import("@tradeos/contracts").DeliveryAvailability):Promise<import("@tradeos/contracts").DeliveryRiderResponse>{
    return this.customerScopedJson(userId,"/v1/marketplace/delivery/me/availability?"+new URLSearchParams({businessId,branchId}),{method:"POST",body:JSON.stringify({expectedRevision,availability})});
  }
  deliveryOrderCapabilities():Promise<import("@tradeos/contracts").DeliveryOrderCapabilities>{
    return this.publicMarketplaceJson("/v1/marketplace/delivery-order-capabilities");
  }
  listDeliveryOrders(userId:string):Promise<import("@tradeos/contracts").DeliveryOrderRequestList>{
    return this.customerScopedJson(userId,"/v1/marketplace/delivery-order-requests",{method:"GET"});
  }
  submitDeliveryOrder(userId:string,input:import("@tradeos/contracts").DeliveryOrderRequestInput):Promise<import("@tradeos/contracts").DeliveryOrderRequestResponse>{
    return this.customerScopedJson(userId,"/v1/marketplace/delivery-order-requests",{method:"POST",body:JSON.stringify(input)});
  }
  recoverDeliveryOrder(userId:string,clientRequestId:string):Promise<import("@tradeos/contracts").DeliveryOrderRecoveryResponse>{
    return this.customerScopedJson(userId,"/v1/marketplace/delivery-order-requests/by-client-request/"+encodeURIComponent(clientRequestId),{method:"GET"});
  }
  cancelDeliveryOrder(userId:string,id:string,expectedRevision:number):Promise<import("@tradeos/contracts").DeliveryOrderRequestResponse>{
    return this.customerScopedJson(userId,"/v1/marketplace/delivery-order-requests/"+encodeURIComponent(id)+"/cancel",{method:"POST",body:JSON.stringify({expectedRevision})});
  }
  listMerchantDeliveryOrders(userId:string,businessId:string,branchId:string):Promise<import("@tradeos/contracts").DeliveryOrderRequestList>{
    return this.customerScopedJson(userId,"/v1/marketplace/merchant/delivery-order-requests?"+new URLSearchParams({businessId,branchId}),{method:"GET"});
  }
  declineMerchantDeliveryOrder(userId:string,businessId:string,branchId:string,id:string,expectedRevision:number):Promise<import("@tradeos/contracts").DeliveryOrderRequestResponse>{
    return this.customerScopedJson(userId,"/v1/marketplace/merchant/delivery-order-requests/"+encodeURIComponent(id)+"/decline?"+new URLSearchParams({businessId,branchId}),{method:"POST",body:JSON.stringify({expectedRevision})});
  }
  deliveryQuoteCapabilities():Promise<import("@tradeos/contracts").DeliveryQuoteCapabilities>{
    return this.publicMarketplaceJson("/v1/marketplace/delivery-quote-capabilities");
  }
  listDeliveryQuotes(userId:string):Promise<import("@tradeos/contracts").DeliveryQuoteList>{
    return this.customerScopedJson(userId,"/v1/marketplace/delivery-quotes",{method:"GET"});
  }
  submitDeliveryQuote(userId:string,input:import("@tradeos/contracts").DeliveryQuoteInput):Promise<import("@tradeos/contracts").DeliveryQuoteResponse>{
    return this.customerScopedJson(userId,"/v1/marketplace/delivery-quotes",{method:"POST",body:JSON.stringify(input)});
  }
  recoverDeliveryQuote(userId:string,clientRequestId:string):Promise<import("@tradeos/contracts").DeliveryQuoteRecoveryResponse>{
    return this.customerScopedJson(userId,"/v1/marketplace/delivery-quotes/by-client-request/"+encodeURIComponent(clientRequestId),{method:"GET"});
  }
  cancelDeliveryQuote(userId:string,id:string,expectedRevision:number):Promise<import("@tradeos/contracts").DeliveryQuoteResponse>{
    return this.customerScopedJson(userId,"/v1/marketplace/delivery-quotes/"+encodeURIComponent(id)+"/cancel",{method:"POST",body:JSON.stringify({expectedRevision})});
  }
  listMerchantDeliveryQuotes(userId:string,businessId:string,branchId:string):Promise<import("@tradeos/contracts").DeliveryQuoteList>{
    return this.customerScopedJson(userId,"/v1/marketplace/merchant/delivery-quotes?"+new URLSearchParams({businessId,branchId}),{method:"GET"});
  }
  decideMerchantDeliveryQuote(userId:string,businessId:string,branchId:string,id:string,decision:import("@tradeos/contracts").DeliveryQuoteDecision):Promise<import("@tradeos/contracts").DeliveryQuoteResponse>{
    return this.customerScopedJson(userId,"/v1/marketplace/merchant/delivery-quotes/"+encodeURIComponent(id)+"/decision?"+new URLSearchParams({businessId,branchId}),{method:"POST",body:JSON.stringify(decision)});
  }
  pickupCapabilities():Promise<{pickupRequestsEnabled:boolean}>{
    return this.publicMarketplaceJson("/v1/marketplace/pickup-capabilities");
  }
  recoverPickupRequest(userId:string,clientRequestId:string):Promise<import("@tradeos/contracts").PickupRecoveryResponse>{
    return this.customerScopedJson(userId,"/v1/marketplace/pickup-requests/by-client-request/"+encodeURIComponent(clientRequestId),{method:"GET"});
  }
  listPickupRequests(userId:string):Promise<PickupRequestList>{
    return this.customerScopedJson(userId,"/v1/marketplace/pickup-requests",{method:"GET"});
  }
  submitPickupRequest(userId:string,input:PickupRequestInput):Promise<PickupRequestResponse>{
    return this.customerScopedJson(userId,"/v1/marketplace/pickup-requests",{method:"POST",body:JSON.stringify(input)});
  }
  cancelPickupRequest(userId:string,requestId:string,expectedRevision:number):Promise<PickupRequestResponse>{
    return this.customerScopedJson(userId,"/v1/marketplace/pickup-requests/"+encodeURIComponent(requestId)+"/cancel",{method:"POST",body:JSON.stringify({expectedRevision})});
  }
  merchantPickupSummary(userId:string,businessId:string,branchId:string):Promise<PickupRequestSummary>{
    return this.customerScopedJson(userId,"/v1/marketplace/merchant/pickup-requests/summary?"+new URLSearchParams({businessId,branchId}),{method:"GET"});
  }
  listMerchantPickupRequests(userId:string,businessId:string,branchId:string):Promise<PickupRequestList>{
    const scope=new URLSearchParams({businessId,branchId});
    return this.customerScopedJson(userId,"/v1/marketplace/merchant/pickup-requests?"+scope,{method:"GET"});
  }
  decideMerchantPickupRequest(userId:string,businessId:string,branchId:string,requestId:string,expectedRevision:number,decision:"ACKNOWLEDGED"|"DECLINED"|"RESERVE"):Promise<PickupRequestResponse>{
    const scope=new URLSearchParams({businessId,branchId});
    return this.customerScopedJson(userId,"/v1/marketplace/merchant/pickup-requests/"+encodeURIComponent(requestId)+(decision==="RESERVE"?"/reserve":"/decision")+"?"+scope,{method:"POST",body:JSON.stringify({expectedRevision,...(decision==="RESERVE"?{}:{decision})})});
  }
  completeMerchantPickupCash(userId:string,businessId:string,branchId:string,requestId:string,expectedRevision:number,expectedTotalMinor:number,cashReceivedMinor:number):Promise<PickupRequestResponse>{
    const scope=new URLSearchParams({businessId,branchId});
    return this.customerScopedJson(userId,"/v1/marketplace/merchant/pickup-requests/"+encodeURIComponent(requestId)+"/complete-cash?"+scope,{method:"POST",body:JSON.stringify({expectedRevision,expectedTotalMinor,cashReceivedMinor,confirmCashReceived:true})});
  }
  // Pin each consumer operation to the already signed-in identity. Never retry a
  // request using credentials from a changed account or overwrite merchant storage.
  async lookupDeviceReceiptEvidence(actor:{userId:string;businessId:string},branchId:string,ids:readonly string[]):Promise<DeviceReceiptEvidenceResponse>{
    const raw=await this.customerScopedJson<unknown>(actor.userId,"/v1/sync/device-receipt-evidence",{method:"POST",body:JSON.stringify({businessId:actor.businessId,branchId,clientMutationIds:ids})});
    return parseDeviceReceiptEvidence(raw,actor.businessId,branchId,ids);
  }
  private async customerScopedJson<T>(userId:string,path:string,init:RequestInit):Promise<T>{
    const snapshot=await this.sessionFence.capture(),session=snapshot.tokens;
    const identity=await this.fetchAuthorized("/v1/me",{method:"GET"},session.accessToken);
    const me=await readJson<MobileMe & ApiErrorPayload>(identity);
    if(!identity.ok||me.user?.id!==userId)throw new SessionExpiredError();
    await this.sessionFence.assert(snapshot);
    const response=await this.fetchAuthorized(path,init,session.accessToken);
    const payload=await readJson<T&ApiErrorPayload>(response);
    await this.sessionFence.assert(snapshot);
    if(response.status===401)throw new SessionExpiredError();
    if(!response.ok)throw apiError(response.status,payload);
    return payload;
  }

  getMe(): Promise<MobileMe> {
    return this.authorizedJson<MobileMe>("/v1/me", { method: "GET" });
  }

  getBusinessContext(businessId: string): Promise<MobileBusinessContext> {
    return this.authorizedJson<MobileBusinessContext>(`/v1/businesses/${encodeURIComponent(businessId)}/context`, { method: "GET" });
  }

  async getPosElectronicReadiness(userId:string,businessId:string,currencyCode:string):Promise<PosElectronicReadiness>{
    return parsePosElectronicReadiness(await this.customerScopedJson<unknown>(userId,"/v1/payments/hubtel/readiness?"+new URLSearchParams({businessId}),{method:"GET",cache:"no-store",redirect:"error"}),businessId,currencyCode);
  }
  async preparePosElectronicCheckout(actor:{userId:string;businessId:string;branchId:string},saleId:string,amountMinor:number,clientRequestId:string):Promise<string>{
    const path="/v1/sales/"+encodeURIComponent(saleId),query="?"+new URLSearchParams({businessId:actor.businessId});
    const raw=await this.customerScopedJson<{sale:MobileSaleDetail}>(actor.userId,path+query,{method:"GET",cache:"no-store",redirect:"error"});
    if(!collectiblePosSale(raw.sale,actor.businessId,actor.branchId,saleId,amountMinor))throw Error("Original pending payment is not available for this branch.");
    const checkout=await this.customerScopedJson<unknown>(actor.userId,path+"/hubtel/checkout",{method:"POST",redirect:"error",body:JSON.stringify({businessId:actor.businessId,clientRequestId})});
    return parsePosHostedCheckout(checkout,saleId,amountMinor);
  }
  async verifyPosElectronicPayment(actor:{userId:string;businessId:string;branchId:string},saleId:string,amountMinor:number):Promise<"PAID"|"UNPAID"|"REFUND_REVIEW">{
    const path="/v1/sales/"+encodeURIComponent(saleId);
    const current=await this.customerScopedJson<{sale:MobileSaleDetail}>(actor.userId,path+"?"+new URLSearchParams({businessId:actor.businessId}),{method:"GET",cache:"no-store",redirect:"error"});
    if(!collectiblePosSale(current.sale,actor.businessId,actor.branchId,saleId,amountMinor))throw Error("Reload the original sale before checking payment.");
    const raw=await this.customerScopedJson<{result:{saleId:string;state:"PAID"|"UNPAID"|"REFUND_REVIEW"}}>(actor.userId,path+"/hubtel/verify",{method:"POST",redirect:"error",body:JSON.stringify({businessId:actor.businessId})});
    if(raw.result?.saleId!==saleId||!["PAID","UNPAID","REFUND_REVIEW"].includes(raw.result.state))throw Error("Provider verification could not be confirmed.");
    return raw.result.state;
  }
  getPosPriceQuote(userId:string,businessId:string,branchId:string,lines:ReadonlyArray<{itemId:string;unitCode:string;quantity:number}>,customerId:string|null=null):Promise<unknown>{
    return this.customerScopedJson(userId,"/v1/pricing/quote",{method:"POST",cache:"no-store",redirect:"error",body:JSON.stringify({businessId,branchId,customerId,lines})});
  }

  getPosBarTabs(userId:string,businessId:string,branchId:string):Promise<unknown>{
    return this.customerScopedJson(userId,"/v1/bar/tabs?"+new URLSearchParams({businessId,branchId}),{method:"GET",cache:"no-store",redirect:"error"});
  }

  getCatalog(businessId: string): Promise<MobileCatalogResponse> {
    const query = new URLSearchParams({ businessId });
    return this.authorizedJson<MobileCatalogResponse>(`/v1/catalog/items?${query.toString()}`, { method: "GET" });
  }

  createCatalogItem(businessId:string,draft:MobileCatalogDraft):Promise<{item:MobileCatalogItem}>{
    return this.authorizedJson("/v1/catalog/items",{method:"POST",body:JSON.stringify({businessId,...draft})});
  }
  updateCatalogItem(businessId:string,itemId:string,patch:MobileCatalogPatch):Promise<{item:MobileCatalogItem}>{
    return this.authorizedJson("/v1/catalog/items/"+encodeURIComponent(itemId),{method:"PATCH",body:JSON.stringify({businessId,...patch})});
  }
  getInventoryDetail(businessId:string,branchId:string,itemId:string):Promise<MobileInventoryDetail>{
    return this.authorizedJson("/v1/inventory/"+encodeURIComponent(itemId)+"?"+new URLSearchParams({businessId,branchId,limit:"50"}).toString(),{method:"GET"});
  }
  managedMediaUrl(path:string|null|undefined):string|null{
    return typeof path==="string"&&/^\/v1\/media\/[0-9a-f-]{36}$/i.test(path)?this.baseUrl+path:null;
  }
  getDocuments(businessId:string,branchId:string):Promise<{documents:MobileDocumentSummary[]}>{
    return this.authorizedJson("/v1/commercial-documents?"+new URLSearchParams({businessId,branchId,limit:"100"}).toString(),{method:"GET"});
  }
  getDocument(businessId:string,id:string):Promise<{document:MobileDocument}>{
    return this.authorizedJson("/v1/commercial-documents/"+encodeURIComponent(id)+"?"+new URLSearchParams({businessId}).toString(),{method:"GET"});
  }
  saveDocument(input:MobileDocumentInput,revision?:{id:string;expectedUpdatedAt:string}):Promise<{document:MobileDocument}>{
    return this.authorizedJson("/v1/commercial-documents"+(revision?"/"+encodeURIComponent(revision.id):""),{method:revision?"PATCH":"POST",body:JSON.stringify({...input,...(revision?{expectedUpdatedAt:revision.expectedUpdatedAt}:{})})});
  }
  changeDocumentStatus(businessId:string,id:string,action:"issue"|"cancel"):Promise<{document:MobileDocument}>{
    return this.authorizedJson("/v1/commercial-documents/"+encodeURIComponent(id)+"/"+action,{method:"POST",body:JSON.stringify({businessId})});
  }
  getSuppliers(businessId:string,query=""):Promise<{suppliers:MobileSupplier[]}>{
    return this.authorizedJson("/v1/suppliers?"+new URLSearchParams({businessId,query,limit:"200"}).toString(),{method:"GET"});
  }
  getSupplier(businessId:string,id:string):Promise<MobileSupplierDetail>{
    return this.authorizedJson("/v1/suppliers/"+encodeURIComponent(id)+"?"+new URLSearchParams({businessId}).toString(),{method:"GET"});
  }
  saveSupplier(businessId:string,input:MobileSupplierInput,revision?:{id:string;expectedUpdatedAt:string}):Promise<{supplier:MobileSupplier}>{
    return this.authorizedJson("/v1/suppliers"+(revision?"/"+encodeURIComponent(revision.id):""),{method:revision?"PATCH":"POST",body:JSON.stringify({businessId,...input,...(revision?{expectedUpdatedAt:revision.expectedUpdatedAt}:{})})});
  }
  getPurchases(businessId:string,branchId:string):Promise<{purchases:MobilePurchase[]}>{
    return this.authorizedJson("/v1/purchases?"+new URLSearchParams({businessId,branchId,limit:"100"}).toString(),{method:"GET"});
  }
  getPurchase(businessId:string,id:string,branchId?:string):Promise<MobilePurchaseDetail>{
    return this.authorizedJson("/v1/purchases/"+encodeURIComponent(id)+"?"+new URLSearchParams({businessId,...(branchId?{branchId}:{})}).toString(),{method:"GET"});
  }
  getPurchaseOrders(businessId:string,branchId:string):Promise<{orders:MobilePurchaseOrderSummary[]}>{
    return this.authorizedJson("/v1/purchase-orders?"+new URLSearchParams({businessId,branchId,limit:"100"}).toString(),{method:"GET"});
  }
  getPurchaseOrder(businessId:string,id:string,branchId?:string):Promise<{order:MobilePurchaseOrder}>{
    return this.authorizedJson("/v1/purchase-orders/"+encodeURIComponent(id)+"?"+new URLSearchParams({businessId,...(branchId?{branchId}:{})}).toString(),{method:"GET"});
  }
  savePurchaseOrder(input:MobilePurchaseOrderInput,revision?:{id:string;expectedUpdatedAt:string}):Promise<{order:MobilePurchaseOrder}>{
    return this.authorizedJson("/v1/purchase-orders"+(revision?"/"+encodeURIComponent(revision.id):""),{method:revision?"PATCH":"POST",body:JSON.stringify({...input,...(revision?{expectedUpdatedAt:revision.expectedUpdatedAt}:{})})});
  }
  changePurchaseOrderStatus(businessId:string,id:string,action:"issue"|"cancel",review?:{branchId:string;expectedUpdatedAt:string;expectedCurrencyCode:string;expectedReceiptCount:number;expectedReceivedTotalMinor:number}):Promise<{order:MobilePurchaseOrder}>{
    return this.authorizedJson("/v1/purchase-orders/"+encodeURIComponent(id)+"/"+action,{method:"POST",body:JSON.stringify({businessId,...review})});
  }
  createTreasuryAccount(businessId:string,input:MobileAccountDraft):Promise<{account:MobileTreasuryAccount}>{
    return this.authorizedJson("/v1/money-accounts",{method:"POST",body:JSON.stringify({businessId,...input})});
  }
  updateTreasuryAccount(businessId:string,id:string,input:{expectedUpdatedAt:string;name:string;provider:string|null;referenceLabel:string|null;allowNegative:boolean;active:boolean}):Promise<{account:MobileTreasuryAccount}>{
    return this.authorizedJson("/v1/money-accounts/"+encodeURIComponent(id),{method:"PATCH",body:JSON.stringify({businessId,...input})});
  }
  setMoneyDefault(businessId:string,branchId:string,method:string,moneyAccountId:string,expectedUpdatedAt:string):Promise<MobileMoneyDefault>{
    return this.authorizedJson("/v1/money-account-defaults",{method:"PUT",body:JSON.stringify({businessId,branchId,method,moneyAccountId,expectedUpdatedAt})});
  }
  getReconciliations(businessId:string,branchId:string):Promise<{reconciliations:MobileReconciliation[]}>{
    return this.authorizedJson("/v1/money-reconciliations?"+new URLSearchParams({businessId,branchId,limit:"100"}).toString(),{method:"GET"});
  }
  getTreasuryAccounts(businessId:string,branchId:string):Promise<{accounts:MobileTreasuryAccount[];totalBalanceMinor:number}>{
    return this.authorizedJson("/v1/money-accounts?"+new URLSearchParams({businessId,branchId}).toString(),{method:"GET"});
  }
  getCashbook(businessId:string,branchId:string):Promise<MobileCashbook>{
    return this.authorizedJson("/v1/cashbook?"+new URLSearchParams({businessId,branchId,limit:"100"}).toString(),{method:"GET"});
  }
  getExpenses(businessId:string,branchId:string):Promise<{expenses:MobileExpense[]}>{
    return this.authorizedJson("/v1/expenses?"+new URLSearchParams({businessId,branchId,limit:"100"}).toString(),{method:"GET"});
  }
  getExpenseCategories(businessId:string):Promise<{categories:MobileExpenseCategory[]}>{
    return this.authorizedJson("/v1/expense-categories?"+new URLSearchParams({businessId}).toString(),{method:"GET"});
  }
  saveExpenseCategory(businessId:string,input:{name:string;active?:boolean},revision?:{id:string;expectedUpdatedAt:string}):Promise<{category:MobileExpenseCategory}>{
    return this.authorizedJson("/v1/expense-categories"+(revision?"/"+encodeURIComponent(revision.id):""),{method:revision?"PATCH":"POST",body:JSON.stringify({businessId,...input,...(revision?{expectedUpdatedAt:revision.expectedUpdatedAt}:{})})});
  }
  private providerPath(businessId:string,suffix:string){
    if(!this.baseUrl.startsWith("https://"))throw new Error("Provider settings require HTTPS.");
    return "/v1/businesses/"+encodeURIComponent(businessId)+suffix;
  }
  getPaymentVault(businessId:string):Promise<PaymentVault>{
    return this.authorizedJson(this.providerPath(businessId,"/payment-gateways/merchant-connections"),{method:"GET"});
  }
  getGatewayOptions(businessId:string):Promise<GatewayOptions>{
    return this.authorizedJson(this.providerPath(businessId,"/payment-gateways"),{method:"GET"});
  }
  setGatewayPreference(businessId:string,providerCode:string,expectedRevision:number):Promise<unknown>{
    return this.authorizedJson(this.providerPath(businessId,"/payment-gateways/preference"),{method:"PUT",body:JSON.stringify({providerCode,expectedRevision})});
  }
  changePaymentCredentials(businessId:string,provider:string,environment:ProviderEnvironment,action:ProviderAction,input:{currentPassword:string;expectedRevision:number;fields?:Record<string,string>}):Promise<{connection:PaymentConnection}>{
    const base=this.providerPath(businessId,"/payment-gateways/merchant-connections"),path=base+"/"+encodeURIComponent(provider)+"/"+environment;
    const url=action==="verify"?provider==="HUBTEL"?base+"/HUBTEL/verify":path+"/verify":action==="request"?path+"/request-activation":path;
    return this.authorizedJson(url,{method:action==="save"?"PUT":action==="revoke"?"DELETE":"POST",body:JSON.stringify({...input,...(action==="verify"&&provider==="HUBTEL"?{environment}:{})})});
  }
  getSmsVault(businessId:string):Promise<SmsVault>{
    return this.authorizedJson(this.providerPath(businessId,"/sms-providers/connections"),{method:"GET"});
  }
  changeSmsCredentials(businessId:string,provider:SmsProvider,action:"save"|"revoke",input:{currentPassword:string;expectedRevision:number;apiSecret?:string;senderId?:string;accountId?:string|null}):Promise<{connection:SmsConnection}>{
    return this.authorizedJson(this.providerPath(businessId,"/sms-providers/connections/"+provider),{method:action==="save"?"PUT":"DELETE",body:JSON.stringify(input)});
  }
  sendHubtelSmsTest(businessId:string,input:{clientRequestId:string;recipient:string;currentPassword:string;confirmOwnership:true}):Promise<HubtelSmsTestResponse>{
    return this.authorizedJson(this.providerPath(businessId,"/sms-providers/HUBTEL_SMS/test-send"),{method:"POST",body:JSON.stringify(input)});
  }
  updateBusinessProfile(businessId:string,input:MobileBusinessPatch):Promise<{business:MobileBusinessProfile}>{
    return this.authorizedJson("/v1/businesses/"+encodeURIComponent(businessId),{method:"PATCH",body:JSON.stringify(input)});
  }
  saveBranch(businessId:string,input:MobileBranchPatch,branchId?:string):Promise<{branch:MobileBranch}>{
    return this.authorizedJson("/v1/businesses/"+encodeURIComponent(businessId)+"/branches"+(branchId?"/"+encodeURIComponent(branchId):""),{method:branchId?"PATCH":"POST",body:JSON.stringify(input)});
  }
  changeBranchActive(businessId:string,branchId:string,active:boolean):Promise<{branch:MobileBranch}>{
    return this.authorizedJson("/v1/businesses/"+encodeURIComponent(businessId)+"/branches/"+encodeURIComponent(branchId)+"/"+(active?"reactivate":"deactivate"),{method:"POST"});
  }
  getStaff(businessId:string):Promise<{staff:StaffDirectoryItem[]}>{
    return this.authorizedJson("/v1/staff?"+new URLSearchParams({businessId}).toString(),{method:"GET"});
  }
  saveStaff(input:CreateStaffRequest|UpdateStaffRequest,staffId?:string):Promise<{staff:StaffDirectoryItem}>{
    return this.authorizedJson("/v1/staff"+(staffId?"/"+encodeURIComponent(staffId):""),{method:staffId?"PATCH":"POST",body:JSON.stringify(input)});
  }
  changeStaffActive(businessId:string,staffId:string,active:boolean):Promise<{staff:StaffDirectoryItem}>{
    return this.authorizedJson("/v1/staff/"+encodeURIComponent(staffId)+"/"+(active?"reactivate":"suspend"),{method:"POST",body:JSON.stringify({businessId})});
  }
  inviteStaff(businessId:string,staffId:string):Promise<StaffInvitationResponse>{
    return this.authorizedJson("/v1/staff/"+encodeURIComponent(staffId)+"/invitations",{method:"POST",body:JSON.stringify({businessId})});
  }
  getStaffBranches(businessId:string,staffId:string):Promise<{branchIds:string[]}>{
    return this.authorizedJson("/v1/staff/"+encodeURIComponent(staffId)+"/branches?"+new URLSearchParams({businessId}).toString(),{method:"GET"});
  }
  setStaffBranches(businessId:string,staffId:string,branchIds:string[]):Promise<{branchIds:string[]}>{
    return this.authorizedJson("/v1/staff/"+encodeURIComponent(staffId)+"/branches",{method:"PUT",body:JSON.stringify({businessId,branchIds})});
  }
  getFinancialReport(businessId:string,branchId:string|null,range:string):Promise<FinancialSummaryReport>{
    return this.authorizedJson("/v1/reports/financial-summary?"+new URLSearchParams({businessId,...(branchId?{branchId}:{}),range}).toString(),{method:"GET"});
  }
  getCreditAging(businessId:string,branchId:string|null):Promise<CreditAgingReport>{
    return this.authorizedJson("/v1/reports/credit-aging?"+new URLSearchParams({businessId,...(branchId?{branchId}:{})}).toString(),{method:"GET"});
  }
  getCashForecast(businessId:string,branchId:string|null,days:number):Promise<CashForecastResponse>{
    return this.authorizedJson("/v1/reports/cash-forecast?"+new URLSearchParams({businessId,...(branchId?{branchId}:{}),days:String(days)}).toString(),{method:"GET"});
  }
  getOperationsCurrent(businessId:string,branchId:string):Promise<MobileOperationsCurrent>{
    return this.authorizedJson("/v1/operations/current?"+new URLSearchParams({businessId,branchId}).toString(),{method:"GET"});
  }
  getOperatingDays(businessId:string,branchId:string):Promise<{days:MobileOperationInterval[]}>{
    return this.authorizedJson("/v1/operations/days?"+new URLSearchParams({businessId,branchId,limit:"30"}).toString(),{method:"GET"});
  }
  getStaffShifts(businessId:string,branchId:string,dayId?:string):Promise<{shifts:MobileOperationInterval[]}>{
    return this.authorizedJson("/v1/operations/shifts?"+new URLSearchParams({businessId,branchId,limit:"100",...(dayId?{dayId}:{})}).toString(),{method:"GET"});
  }
  getShiftPolicy(businessId:string,branchId:string):Promise<{policy:MobileShiftPolicy}>{
    return this.authorizedJson("/v1/operations/sale-shift-policy?"+new URLSearchParams({businessId,branchId}).toString(),{method:"GET"});
  }
  updateShiftPolicy(businessId:string,branchId:string,input:{required:boolean;expectedRevision:string|null;reason:string}):Promise<{policy:MobileShiftPolicy}>{
    return this.authorizedJson("/v1/operations/sale-shift-policy?"+new URLSearchParams({businessId,branchId}).toString(),{method:"PATCH",body:JSON.stringify(input)});
  }
  getOwnCashShift(businessId:string,branchId:string):Promise<MobileOwnCashShiftStatus>{
    const query=new URLSearchParams({businessId,branchId});
    return this.authorizedJson<MobileOwnCashShiftStatus>(
      "/v1/operations/current?"+query.toString(),{method:"GET"},
    );
  }

  getInventory(businessId: string, branchId: string, search = ""): Promise<MobileInventoryResponse> {
    const query = new URLSearchParams({ businessId, branchId });
    const normalized = search.trim();
    if (normalized) query.set("query", normalized);
    return this.authorizedJson<MobileInventoryResponse>(`/v1/inventory?${query.toString()}`, { method: "GET" });
  }

  getMoneyAccounts(businessId:string,branchId:string):Promise<{accounts:MobileMoneyAccount[]}>{
    return this.authorizedJson("/v1/money-accounts?"+new URLSearchParams({businessId,branchId}).toString(),{method:"GET"});
  }
  getMoneyDefaults(businessId:string,branchId:string):Promise<{defaults:MobileMoneyDefault[]}>{
    return this.authorizedJson("/v1/money-account-defaults?"+new URLSearchParams({businessId,branchId}).toString(),{method:"GET"});
  }
  updateCustomerCredit(businessId:string,customerId:string,input:Pick<CustomerUpdateInput,"expectedUpdatedAt"|"creditLimitMinor"|"creditTermsDays"|"active">):Promise<{customer:MobileCustomer}>{
    return this.authorizedJson("/v1/customers/"+encodeURIComponent(customerId),{method:"PATCH",body:JSON.stringify({businessId,expectedUpdatedAt:input.expectedUpdatedAt,creditLimitMinor:input.creditLimitMinor,creditTermsDays:input.creditTermsDays,active:input.active})});
  }
  getCustomers(businessId:string,search=""):Promise<{customers:MobileCustomer[]}>{
    const query=new URLSearchParams({businessId,limit:"200"});
    if(search.trim())query.set("query",search.trim());
    return this.authorizedJson<{customers:MobileCustomer[]}>("/v1/customers?"+query.toString(),{method:"GET"});
  }
  getCustomer(businessId:string,customerId:string):Promise<MobileCustomerDetail>{
    const query=new URLSearchParams({businessId,limit:"100"});
    return this.authorizedJson<MobileCustomerDetail>("/v1/customers/"+encodeURIComponent(customerId)+"?"+query.toString(),{method:"GET"});
  }
  createCustomerContact(businessId:string,input:Pick<CustomerCreateInput,"name"|"phone"|"email">):Promise<{customer:MobileCustomer}>{
    return this.authorizedJson<{customer:MobileCustomer}>("/v1/customers",{
      method:"POST",body:JSON.stringify({businessId,name:input.name,phone:input.phone,email:input.email}),
    });
  }
  updateCustomerContact(businessId:string,customerId:string,input:Pick<CustomerUpdateInput,"name"|"phone"|"email"|"expectedUpdatedAt">):Promise<{customer:MobileCustomer}>{
    return this.authorizedJson<{customer:MobileCustomer}>("/v1/customers/"+encodeURIComponent(customerId),{
      method:"PATCH",body:JSON.stringify({businessId,name:input.name,phone:input.phone,email:input.email,expectedUpdatedAt:input.expectedUpdatedAt}),
    });
  }
  getSales(businessId:string,branchId:string,search=""):Promise<{sales:MobileSaleSummary[]}>{
    const query=new URLSearchParams({businessId,branchId,limit:"100"});
    if(search.trim())query.set("query",search.trim());
    return this.authorizedJson<{sales:MobileSaleSummary[]}>("/v1/sales?"+query.toString(),{method:"GET"});
  }
  getSale(businessId:string,saleId:string):Promise<{sale:MobileSaleDetail}>{
    const query=new URLSearchParams({businessId});
    return this.authorizedJson<{sale:MobileSaleDetail}>("/v1/sales/"+encodeURIComponent(saleId)+"?"+query.toString(),{method:"GET"});
  }

  askBusinessQuestion(
    businessId: string, branchId: string, question: string,
  ): Promise<BusinessQuestionResponse> {
    return this.authorizedJson<BusinessQuestionResponse>("/v1/intelligence/question", {
      method: "POST",
      body: JSON.stringify({ businessId, branchId, question }),
    });
  }

  getMerchantAutomation(userId:string,businessId:string,branchId:string):Promise<MerchantAutomationView>{
    return this.customerScopedJson(userId,"/v1/intelligence/automation?"+new URLSearchParams({businessId,branchId}),{method:"GET",cache:"no-store",redirect:"error"});
  }
  saveMerchantAutomation(userId:string,businessId:string,branchId:string,input:MerchantAutomationConfigUpdate):Promise<MerchantAutomationView>{
    return this.customerScopedJson(userId,"/v1/intelligence/automation/config?"+new URLSearchParams({businessId,branchId}),{method:"PUT",redirect:"error",body:JSON.stringify(input)});
  }
  proposeMerchantAutomation(userId:string,businessId:string,branchId:string):Promise<MerchantAutomationView&{proposedCount:number}>{
    return this.customerScopedJson(userId,"/v1/intelligence/automation/propose?"+new URLSearchParams({businessId,branchId}),{method:"POST",redirect:"error"});
  }
  decideMerchantAutomation(userId:string,businessId:string,branchId:string,runId:string,decision:"APPROVE"|"REJECT"):Promise<MerchantAutomationRun>{
    return this.customerScopedJson(userId,"/v1/intelligence/automation/runs/"+encodeURIComponent(runId)+"/decision?"+new URLSearchParams({businessId,branchId}),{method:"POST",redirect:"error",body:JSON.stringify({decision})});
  }
  getItemIntelligence(userId:string,businessId:string,branchId:string,itemId:string,horizonDays:7|14|30):Promise<InventoryIntelligenceReport>{
    return this.customerScopedJson(userId,"/v1/intelligence/inventory?"+new URLSearchParams({businessId,branchId,itemId,horizonDays:String(horizonDays)}),{method:"GET",cache:"no-store",redirect:"error"});
  }
  getSyncReview(userId:string,businessId:string,branchId:string):Promise<SyncReviewResponse>{
    return this.customerScopedJson(userId,"/v1/sync/review?"+new URLSearchParams({businessId,branchId}),{method:"GET",cache:"no-store",redirect:"error"});
  }
  getBusinessActions(userId:string,businessId:string,branchId:string):Promise<BusinessActionListResponse>{
    return this.customerScopedJson(userId,"/v1/intelligence/actions?"+new URLSearchParams({businessId,branchId}),{method:"GET",cache:"no-store",redirect:"error"});
  }
  generateBusinessActions(userId:string,businessId:string,branchId:string):Promise<BusinessActionListResponse>{
    return this.customerScopedJson(userId,"/v1/intelligence/actions/generate?"+new URLSearchParams({businessId,branchId}),{method:"POST",redirect:"error"});
  }
  updateBusinessAction(userId:string,businessId:string,branchId:string,action:BusinessActionItem,state:BusinessActionState,reviewOutcome?:BusinessReviewOutcome):Promise<BusinessActionItem>{
    if(action.businessId!==businessId||action.branchId!==branchId)throw new Error("Task context mismatch.");
    return this.customerScopedJson(userId,"/v1/intelligence/actions/"+encodeURIComponent(action.id)+"?"+new URLSearchParams({businessId,branchId}),{method:"PATCH",redirect:"error",body:JSON.stringify({state,expectedState:action.state,expectedUpdatedAt:action.updatedAt,...(reviewOutcome===undefined?{}:{reviewOutcome})})});
  }
  explainBusinessAction(userId:string,businessId:string,branchId:string,actionId:string):Promise<BusinessActionExplanation>{
    return this.customerScopedJson(userId,"/v1/intelligence/actions/"+encodeURIComponent(actionId)+"/explanation?"+new URLSearchParams({businessId,branchId}),{method:"GET",cache:"no-store",redirect:"error"});
  }
  getAccountObligationOverview(userId:string,businessId:string,branchId:string,kind:AccountObligationKind,id:string):Promise<AccountObligationOverview>{
    return this.customerScopedJson(userId,"/v1/intelligence/accounts/"+kind+"/"+encodeURIComponent(id)+"?"+new URLSearchParams({businessId,branchId}),{method:"GET",cache:"no-store",redirect:"error"});
  }
  getBusinessEntitlementOverview(userId:string,businessId:string):Promise<BusinessEntitlementOverview>{
    return this.customerScopedJson(userId,"/v1/businesses/"+encodeURIComponent(businessId)+"/entitlements",{method:"GET",cache:"no-store",redirect:"error"});
  }
  getMerchantBillingOverview(userId:string,businessId:string):Promise<MerchantBillingOverview>{
    return this.customerScopedJson(userId,"/v1/billing/overview?"+new URLSearchParams({businessId}),{method:"GET",cache:"no-store",redirect:"error"});
  }
  getBusinessBriefing(userId:string,businessId:string,branchId:string,range:BusinessBriefingRange):Promise<BusinessBriefing>{
    return this.customerScopedJson(userId,"/v1/intelligence/briefing?"+new URLSearchParams({businessId,branchId,range}),{method:"GET",cache:"no-store",redirect:"error"});
  }

  getBusinessNotifications(businessId: string, branchId: string): Promise<BusinessNotificationsResponse> {
    const query = new URLSearchParams({ businessId, branchId });
    return this.authorizedJson<BusinessNotificationsResponse>(
      `/v1/intelligence/notifications?${query.toString()}`, { method: "GET" },
    );
  }

  acknowledgeBusinessNotification(
    businessId: string, branchId: string, kind: BusinessNotificationKind, notificationId: string,
  ): Promise<{ readAt: string }> {
    const query = new URLSearchParams({ businessId, branchId });
    const id = encodeURIComponent(notificationId);
    return this.authorizedJson<{ readAt: string }>(
      `/v1/intelligence/notifications/${encodeURIComponent(kind)}/${id}/read?${query.toString()}`,
      { method: "POST" },
    );
  }

  /** Economic writes retain their original authenticated operator, branch and
   * installation. A 401 or uncertain response requires reconciliation with
   * the same mutation ID, not transparent replay under another session. */
  async pushForWorkspace(actor:{userId:string;businessId:string;branchId:string;role:string;staffId:string|null},request:SyncPushRequest):Promise<SyncResponse>{
    if(!request.mutations.length||request.mutations.some(m=>m.businessId!==actor.businessId||m.branchId!==actor.branchId))throw Error("Mutation workspace differs from the active branch.");
    const snapshot=await this.sessionFence.capture();
    const deviceKey=await this.options.persistence.getOrCreateDeviceKey();
    if(request.mutations.some(m=>m.clientId!==deviceKey))throw Error("Queued device identity differs from this installation. Preserve the original record for review.");
    await this.sessionFence.assert(snapshot);
    const identity=await this.fetchAuthorized("/v1/me",{method:"GET"},snapshot.tokens.accessToken);
    if(!identity.ok)throw new SessionExpiredError();
    const me=await readJson<MobileMe>(identity);
    await this.sessionFence.assert(snapshot);
    if(me.user?.id!==actor.userId||me.client?.deviceKey!==deviceKey||me.client.platform!==this.options.platform||!me.memberships?.some(m=>m.businessId===actor.businessId&&m.role===actor.role&&m.staffId===actor.staffId&&m.businessStatus==="ACTIVE"))throw new SessionExpiredError("The current operator or installation could not be verified. Sign in again before synchronizing.");
    const response=await this.fetchAuthorized("/v1/sync",{method:"POST",body:JSON.stringify(request)},snapshot.tokens.accessToken);
    if(response.status===401)throw new SessionExpiredError();
    const payload=await readJson<SyncResponse&ApiErrorPayload>(response);
    await this.sessionFence.assert(snapshot);
    if(!response.ok)throw apiError(response.status,payload);
    return payload;
  }

  push(request: SyncPushRequest): Promise<SyncResponse> {
    return this.authorizedJson<SyncResponse>("/v1/sync", {
      method: "POST",
      body: JSON.stringify(request),
    });
  }

  async logout(): Promise<void> {
    return this.sessionFence.transition(async()=>{
    const session = await this.options.persistence.loadSession();
    try {
      if (session) {
        await this.fetchImpl(`${this.baseUrl}/v1/auth/logout`, {
          method: "POST",redirect:"error",cache:"no-store",credentials:"omit",
          headers: { authorization: `Bearer ${session.accessToken}` },
        });
      }
    } catch {
      // Local sign-out is authoritative for this device even when the network is down.
    } finally {
      await this.options.persistence.clearSession();
    }
    return {value:undefined,activate:false};
    });
  }

  // Pin every email operation to the same authenticated account and exact tokens.
  // No refresh/replay after an uncertain POST and no offline queue.
  async openCommercialEmailSession(userId:string,businessId:string,branchId:string,documentId:string):Promise<CommercialEmailSession>{
    if(!this.baseUrl.startsWith("https://"))throw new Error("Email delivery requires HTTPS.");
    const snapshot=await this.sessionFence.capture(),session=snapshot.tokens;
    const assertCurrent=()=>this.sessionFence.assert(snapshot);
    const send=async(path:string,init:RequestInit)=>{
      await assertCurrent();
      const response=await this.fetchAuthorized(path,{...init,redirect:"error",credentials:"omit",cache:"no-store"},session.accessToken);
      await assertCurrent();
      if(response.status===401)throw new SessionExpiredError("Refresh the workspace before reviewing an email.");
      return response;
    };
    const meResponse=await send("/v1/me",{method:"GET"});
    const me=await readJson<MobileMe&ApiErrorPayload>(meResponse);
    if(!meResponse.ok||me.user?.id!==userId||!me.memberships?.some(m=>m.businessId===businessId&&m.businessStatus==="ACTIVE"&&!!m.staffId&&["OWNER","ADMIN","MANAGER"].includes(m.role)))throw new SessionExpiredError();
    const root="/v1/commercial-documents/"+encodeURIComponent(documentId)+"/email-deliveries";
    const scope={businessId,branchId},query="?"+new URLSearchParams(scope);
    const json=async<T>(path:string,init:RequestInit):Promise<T>=>{
      const res=await send(path,init);const payload=await readJson<T&ApiErrorPayload>(res);
      await assertCurrent();if(!res.ok)throw apiError(res.status,payload);return payload;
    };
    const post=(path:string,body:object)=>json<{delivery:CommercialEmailDelivery}>(path,{method:"POST",body:JSON.stringify({...scope,...body})});
    return {
      assertCurrent,
      list:()=>json(root+query,{method:"GET"}),
      prepare:(clientRequestId,recipientEmail)=>post(root,{clientRequestId,recipientEmail}),
      preview:async deliveryId=>{
        const res=await send(root+"/"+encodeURIComponent(deliveryId)+"/pdf"+query,{method:"GET"});
        if(!res.ok||!res.headers.get("content-type")?.toLowerCase().startsWith("application/pdf"))throw new Error("Private PDF unavailable.");
        const length=Number(res.headers.get("content-length")??0);
        if(length>2097152)throw new Error("PDF exceeds supported size.");
        const bytes=new Uint8Array(await res.arrayBuffer());
        await assertCurrent();
        if(bytes.length<5||bytes.length>2097152||String.fromCharCode(...bytes.slice(0,5))!=="%PDF-")throw new Error("Invalid PDF.");
        return bytes;
      },
      authorize:(deliveryId,recipientEmail,pdfSha256)=>post(root+"/"+encodeURIComponent(deliveryId)+"/authorize",{recipientEmail,pdfSha256,recipientConfirmed:true,consentConfirmed:true}),
      cancel:deliveryId=>post(root+"/"+encodeURIComponent(deliveryId)+"/cancel",{})
    };
  }

  async downloadDocumentPdf(kind:"receipt"|"document",businessId:string,branchId:string,id:string,paper:"A5"|"80mm"|"58mm"):Promise<Uint8Array>{
    if(!this.baseUrl.startsWith("https://"))throw new Error("PDF delivery requires HTTPS.");
    if(!validPdfScope(kind,businessId,branchId,id,paper))throw new Error("Invalid PDF reference or paper size.");
    const path=(kind==="receipt"?"/v1/sales/"+encodeURIComponent(id)+"/receipt.pdf":"/v1/commercial-documents/"+encodeURIComponent(id)+"/pdf")+"?"+new URLSearchParams({businessId,branchId,paper}).toString();
    const snapshot=await this.sessionFence.capture(),session=snapshot.tokens;
    // Binary exports must never retry under a different account. A stale
    // session is refreshed through the ordinary workspace request path.
    const response=await this.fetchAuthorized(path,{method:"GET",cache:"no-store",redirect:"error"},session.accessToken);
    if(response.status===401)throw new SessionExpiredError("Refresh the workspace before exporting a PDF.");
    const data=await readVerifiedPdfBytes(response);
    await this.sessionFence.assert(snapshot);
    return data;
  }

  private async authorizedJson<T>(path:string,init:RequestInit):Promise<T>{
    let snapshot=await this.sessionFence.capture();
    let response=await this.fetchAuthorized(path,init,snapshot.tokens.accessToken);
    if(response.status===401){
      snapshot=await this.sessionFence.refresh(snapshot,token=>this.requestRefresh(token));
      await this.sessionFence.assert(snapshot);
      response=await this.fetchAuthorized(path,init,snapshot.tokens.accessToken);
      if(response.status===401){
        await this.sessionFence.invalidate(snapshot);
        throw new SessionExpiredError();
      }
    }
    const payload=await readJson<T&ApiErrorPayload>(response);
    await this.sessionFence.assert(snapshot);
    if(!response.ok)throw apiError(response.status,payload);
    return payload;
  }

  private fetchAuthorized(path:string,init:RequestInit,accessToken:string):Promise<Response>{
    const headers:Record<string,string>={authorization:`Bearer ${accessToken}`};
    if(init.body!==undefined)headers["content-type"]="application/json";
    return this.fetchImpl(this.baseUrl+path,{...init,redirect:"error",cache:"no-store",credentials:"omit",headers});
  }

  private async requestRefresh(refreshToken:string):Promise<MobileSessionTokens|null>{
    const response=await this.fetchImpl(this.baseUrl+"/v1/auth/refresh",{method:"POST",redirect:"error",cache:"no-store",credentials:"omit",headers:{"content-type":"application/json"},body:JSON.stringify({refreshToken})});
    const payload=await readJson<SessionResponse&ApiErrorPayload>(response);
    if(!response.ok||!isSessionTokens(payload.session))return null;
    return payload.session;
  }

}

async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new MobileApiError("TradeOS returned an unreadable response.", 502, "INVALID_API_RESPONSE");
  }
}

function apiError(statusCode: number, payload: ApiErrorPayload): MobileApiError {
  return new MobileApiError(
    payload.message ?? "TradeOS could not complete the request.",
    statusCode,
    payload.error ?? "API_REQUEST_FAILED",
    payload.error==="MARKETPLACE_STOCK_CHANGED"?parseMarketplaceStockChanges(payload.stockChanges):[],
  );
}

function isSessionTokens(value: unknown): value is MobileSessionTokens {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Partial<MobileSessionTokens>;
  return typeof row.accessToken === "string" && row.accessToken.length > 0
    && typeof row.refreshToken === "string" && row.refreshToken.length > 0
    && typeof row.accessExpiresAt === "string" && row.accessExpiresAt.length > 0
    && typeof row.refreshExpiresAt === "string" && row.refreshExpiresAt.length > 0;
}