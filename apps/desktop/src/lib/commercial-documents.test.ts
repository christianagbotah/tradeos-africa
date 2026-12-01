import {describe,it,expect} from "vitest";
import {parseCommercialDocument,parseDocumentDirectory,documentShareable,canReadDocuments,buildDocumentCreate,parseDocumentRequestEvidence,parseDocumentRequestMarker} from "./commercial-documents.js";
const id="11111111-1111-4111-8111-111111111111",b="22222222-2222-4222-8222-222222222222",branch="33333333-3333-4333-8333-333333333333",scope={businessId:b,branchId:branch,currencyCode:"GHS"};
const at="2026-12-01T00:00:00Z";
const row={...scope,id,documentNumber:"QT-00001",kind:"QUOTATION",status:"ISSUED",customerId:null,customerName:"Synthetic",customerPhone:null,customerEmail:null,notes:"",subtotalMinor:1000,taxMinor:150,totalMinor:1150,expiresAt:null,issuedAt:at,createdAt:at,updatedAt:at};
const line={id,itemId:id,itemName:"Item",saleUnitCode:"EA",quantity:1,unitNetMinor:1000,lineNetMinor:1000,lineTaxMinor:150,lineTotalMinor:1150};
describe("Desktop commercial document directory",()=>{
 it("validates exact branch and financial totals, strips unrecognized data",()=>{
  expect(parseDocumentDirectory({documents:[{...row,extra:"private"}]},scope)).toEqual([row]);
  const detail=parseCommercialDocument({document:{...row,companyLogoUrl:"/v1/media/"+id,lines:[line]}},scope,id);
  expect(detail.companyLogoUrl).toBe("/v1/media/"+id);expect(detail.lines).toEqual([line]);
  expect(documentShareable(detail)).toBe(true);
 });
 it("rejects foreign scope, duplicate refs, unsafe money and inconsistent totals",()=>{
  for(const r of [{...row,branchId:"foreign"},{...row,totalMinor:NaN},{...row,totalMinor:1151},{...row,currencyCode:"USD"}])expect(()=>parseDocumentDirectory({documents:[r]},scope)).toThrow();
  expect(()=>parseDocumentDirectory({documents:[row,row]},scope)).toThrow();
  expect(()=>parseCommercialDocument({document:{...row,lines:[{...line,lineNetMinor:999,lineTotalMinor:1149}]}},scope,id)).toThrow();
 });
 it("rejects external branding and limits customer preparation to issued unexpired docs",()=>{
  const d=parseCommercialDocument({document:{...row,companyLogoUrl:"https://example.test/unsafe.png",lines:[line]}},scope,id);
  expect(d.companyLogoUrl).toBeNull();expect(documentShareable({...d,status:"DRAFT"})).toBe(false);expect(documentShareable({...d,status:"CANCELLED"})).toBe(false);expect(documentShareable({...d,expiresAt:at},Date.parse(at))).toBe(false);expect(canReadDocuments("POS_ATTENDANT")).toBe(false);
 });
});

it("builds exact original draft without trusting client prices and verifies lookup scope",()=>{
 const draft={requestId:id,kind:"PROFORMA" as const,customerName:" Customer ",customerPhone:"",customerEmail:"",notes:"",expiry:"",lines:[{itemId:id,saleUnitCode:"EA",quantity:"2.5"}]};
 const catalog=[{id,businessId:b,name:"Item",sku:null,active:true,units:[{code:"EA",label:"Each",canSell:true,defaultSalePriceMinor:500}]}];
 expect(buildDocumentCreate(draft,scope,catalog)).toMatchObject({clientRequestId:id,customerName:"Customer",lines:[{itemId:id,saleUnitCode:"EA",quantity:2.5}]});
 expect(()=>buildDocumentCreate({...draft,lines:[{...draft.lines[0]!,quantity:"1e4"}]},scope,catalog)).toThrow();
 const response={...scope,clientRequestId:id,document:null};expect(parseDocumentRequestEvidence(response,scope,id)).toBeNull();
 expect(()=>parseDocumentRequestEvidence({...response,clientRequestId:b},scope,id)).toThrow();
 expect(()=>parseDocumentRequestMarker("")).toThrow();
});
