import {useEffect,useRef,useState} from "react";
import type {DesktopRuntime,DesktopReadyState} from "../lib/desktop-runtime.js";
import {canRecordDesktopReceipt,eligibleReceivingAccounts,receiptAmount,type CustomerRecord,type ReceivingAccount} from "../lib/customer-directory.js";
import {fmtMoneyMinor} from "../lib/format.js";

export function CustomerReceiptPanel({runtime,ready,customer,online,disabled,onBusy,onRecorded}:{runtime:DesktopRuntime;ready:DesktopReadyState;customer:CustomerRecord;online:boolean;disabled:boolean;onBusy:(busy:boolean)=>void;onRecorded:()=>void}){
 const [opened,setOpened]=useState(false),[accounts,setAccounts]=useState<ReceivingAccount[]>([]),[amount,setAmount]=useState(""),[account,setAccount]=useState(""),[review,setReview]=useState(false),[message,setMessage]=useState(""),[blocked,setBlocked]=useState(false);
 const lock=useRef(false),alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const currency=ready.business.currencyCode;
 const allowed=online&&customer.active&&canRecordDesktopReceipt(ready.membership.role);
 const selected=accounts.find(a=>a.id===account);
 const actor={userId:ready.user.id,businessId:ready.business.id,role:ready.membership.role,staffId:ready.membership.staffId};
 async function open(){
  if(!allowed||disabled||lock.current||blocked)return;
  lock.current=true;onBusy(true);setMessage("");
  try{
   const raw=await runtime.api.getReceivingAccounts(actor,ready.branch.id);
   const current=runtime.getCurrentReadyState();
   if(!current||current.user.id!==actor.userId||current.business.id!==actor.businessId||current.branch.id!==ready.branch.id||current.membership.role!==actor.role||current.membership.staffId!==actor.staffId)throw Error("Workspace changed.");
   if(alive.current){setAccounts(eligibleReceivingAccounts(raw,actor.businessId,ready.branch.id,currency));setOpened(true);}
  }catch{if(alive.current)setMessage("Receiving accounts unavailable. Reconnect and retry.");}
  finally{lock.current=false;if(alive.current)onBusy(false);}
 }
 async function submit(){
  if(!allowed||disabled||lock.current||blocked||!selected)return;
  let minor:number;
  try{minor=receiptAmount(amount,currency);}catch(e){setMessage(e instanceof Error?e.message:"Invalid amount.");return;}
  if(!review){setReview(true);setMessage("");return;}
  lock.current=true;onBusy(true);
  try{
   const result=await runtime.recordCustomerReceipt({customerId:customer.id,amountMinor:minor,method:selected.method,moneyAccountId:selected.id},online);
   if(!alive.current)return;
   if(result.outcome==="SYNCED"&&result.payment){
    setMessage("Recorded payment "+result.payment.paymentId+". Verified balance: "+fmtMoneyMinor(result.payment.balanceMinor,currency));setOpened(false);setReview(false);setAmount("");setAccount("");onRecorded();
   }else{
    setBlocked(true);setMessage("Receipt "+result.clientMutationId+" requires "+(result.outcome==="PENDING"?"synchronization":"review")+". Do not record a replacement. Check Sync & review and the customer ledger.");
   }
  }catch(e){if(alive.current)setMessage(e instanceof Error?e.message:"Receipt unavailable. Check the ledger and sync records before retrying.");}
  finally{lock.current=false;if(alive.current)onBusy(false);}
 }
 if(!canRecordDesktopReceipt(ready.membership.role))return null;
 return <section><h3>Record customer funds received</h3><p>Record an actual receipt into a configured account. This does not initiate a charge or transfer.</p>
 {message&&<p role="status">{message}</p>}
 {!opened?<button className="dsk-btn dsk-btn--outline" type="button" disabled={!allowed||disabled||blocked} onClick={()=>void open()}>Record receipt</button>:<form onSubmit={e=>{e.preventDefault();void submit();}}>
 <label>Receiving account <select className="dsk-input" value={account} disabled={disabled||review||blocked} onChange={e=>setAccount(e.target.value)} required><option value="">Select account</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name} · {a.method}</option>)}</select></label>
 {accounts.length===0&&<p>No active receiving account is available for this branch and currency.</p>}
 <label>Amount received ({currency==="GHS"?"₵":currency}) <input className="dsk-input" inputMode="decimal" value={amount} disabled={disabled||review||blocked} onChange={e=>setAmount(e.target.value)} required/></label>
 {review&&<p>Confirm {amount} {currency==="GHS"?"₵":currency} already received from {customer.name} into {selected?.name}.</p>}
 <button className="dsk-btn dsk-btn--gold" type="submit" disabled={!allowed||disabled||blocked||!selected}>{review?"Confirm receipt":"Review receipt"}</button>
 <button className="dsk-btn dsk-btn--outline" type="button" disabled={disabled||blocked} onClick={()=>{setReview(false);setOpened(false);}}>Cancel</button>
 </form>}</section>;
}
