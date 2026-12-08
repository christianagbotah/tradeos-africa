type Scope={businessId:string;branchId:string};
export type TabSale={saleId:string;obligationId:string;commandId:string;actorStaffId:string;linkedAt:string;originalMinor:number;openMinor:number};
export type Tab=Scope&{tabId:string;customerId:string;label:string;currencyCode:string;openedBy:string;openedAt:string;closedBy:string|null;closedAt:string|null;closeCommandId:string|null;closeNote:string|null;state:"OPEN"|"CLOSED";originalMinor:number;openMinor:number;sales:TabSale[]};
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const id=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const money=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const time=(v:unknown):v is string=>typeof v==="string"&&Number.isFinite(Date.parse(v));
const text=(v:unknown,n:number):v is string=>typeof v==="string"&&v.trim()===v&&v.length>0&&v.length<=n&&!/[\u0000-\u001f\u007f]/.test(v);
const scoped=(v:Record<string,unknown>,s:Scope)=>v.businessId===s.businessId&&v.branchId===s.branchId;
export function verifyTab(v:unknown,s:Scope,currency:string):Tab{
 if(!record(v)||!scoped(v,s)||v.currencyCode!==currency||!id(v.tabId)||!id(v.customerId)||!id(v.openedBy)||!text(v.label,80)||!time(v.openedAt)||!money(v.originalMinor)||!money(v.openMinor)||!Array.isArray(v.sales)||v.sales.length>500)throw Error("Invalid tab evidence.");
 if(v.state==="OPEN"){if(v.closedBy!==null||v.closedAt!==null||v.closeCommandId!==null||v.closeNote!==null)throw Error("Invalid open tab evidence.");}
 else if(v.state!=="CLOSED"||!id(v.closedBy)||!id(v.closeCommandId)||!time(v.closedAt)||Date.parse(v.closedAt)<Date.parse(v.openedAt)||!text(v.closeNote,250))throw Error("Invalid closed tab evidence.");
 let original=0n,open=0n;const sales=new Set<string>(),obligations=new Set<string>();
 for(const x of v.sales){if(!record(x)||!id(x.saleId)||!id(x.obligationId)||!id(x.commandId)||!id(x.actorStaffId)||!time(x.linkedAt)||Date.parse(x.linkedAt)<Date.parse(v.openedAt)||!money(x.originalMinor)||x.originalMinor===0||!money(x.openMinor)||x.openMinor>x.originalMinor||sales.has(x.saleId)||obligations.has(x.obligationId))throw Error("Invalid linked sale evidence.");sales.add(x.saleId);obligations.add(x.obligationId);original+=BigInt(x.originalMinor);open+=BigInt(x.openMinor);}
 if(original!==BigInt(v.originalMinor)||open!==BigInt(v.openMinor))throw Error("Tab balance does not reconcile.");
 return v as unknown as Tab;
}
export function verifyTabList(v:unknown,s:Scope,currency:string){if(!record(v)||!scoped(v,s)||!Array.isArray(v.tabs)||v.tabs.length>100||typeof v.hasMore!=="boolean")throw Error("Tab list unavailable.");const tabs=v.tabs.map(x=>verifyTab(x,s,currency));if(new Set(tabs.map(x=>x.tabId)).size!==tabs.length||new Set(tabs.filter(x=>x.state==="OPEN").map(x=>x.customerId)).size!==tabs.filter(x=>x.state==="OPEN").length)throw Error("Duplicate tab evidence.");return {tabs,hasMore:v.hasMore};}
export type NativeTabSelection=Scope&{tabId:string;customerId:string;currencyCode:string;label:string};
export function tabSelection(t:Tab):NativeTabSelection{return {businessId:t.businessId,branchId:t.branchId,tabId:t.tabId,customerId:t.customerId,currencyCode:t.currencyCode,label:t.label};}
export function allowsNativeTab(businessType:string,role:string,online:boolean){return online&&businessType==="DRINKING_SPOT"&&["OWNER","ADMIN","MANAGER"].includes(role);}
export function verifySelectedTab(selection:NativeTabSelection,raw:unknown,scope:Scope,currency:string){
 if(selection.businessId!==scope.businessId||selection.branchId!==scope.branchId||selection.currencyCode!==currency||!id(selection.tabId)||!id(selection.customerId))throw Error("Selected tab does not belong to the active branch.");
 const t=verifyTabList(raw,scope,currency).tabs.find(x=>x.tabId===selection.tabId&&x.customerId===selection.customerId&&x.state==="OPEN"&&x.label===selection.label);
 if(!t)throw Error("Selected tab is no longer available. Refresh before checkout.");
 return t;
}
