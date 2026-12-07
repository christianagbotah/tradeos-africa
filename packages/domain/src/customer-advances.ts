/** Proposed customer-advance liability model. All evidence IDs must be
 * resolved and authorized by the future transactional server integration.
 * No cash, stock, sales or provider side effects occur in this module.
 */
export type AdvanceScope={businessId:string;branchId:string;customerId:string;currencyCode:string};
export type AdvanceKind="RECEIVE"|"ALLOCATE_TO_POSTED_SALE"|"REFUND_UNUSED";
export type AdvanceCommand=AdvanceScope&{
 commandId:string;expectedRevision:number;kind:AdvanceKind;
 amountMinor:number;sourceId:string;actorStaffId:string;reason:string;
};
export type AdvanceEvent=AdvanceCommand&{revision:number;liabilityDeltaMinor:number;balanceAfterMinor:number};
export type AdvanceAccount=AdvanceScope&{revision:number;balanceMinor:number;receivedMinor:number;allocatedMinor:number;refundedMinor:number;events:readonly AdvanceEvent[]};
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
function requireId(v:unknown):string{
 if(!uuid(v))throw new Error("Valid liability evidence identifiers are required.");return v.toLowerCase();
}
function checked(v:number):number{
 if(!Number.isSafeInteger(v)||v<0)throw new Error("Advance balance is outside supported precision.");return v;
}
function normalizeScope(s:AdvanceScope):AdvanceScope{
 if(typeof s.currencyCode!=="string"||!(/^[A-Z]{3}$/).test(s.currencyCode))throw new Error("Invalid liability currency.");
 return {businessId:requireId(s.businessId),branchId:requireId(s.branchId),customerId:requireId(s.customerId),currencyCode:s.currencyCode};
}
function equalScope(a:AdvanceScope,b:AdvanceScope){return a.businessId===b.businessId&&a.branchId===b.branchId&&a.customerId===b.customerId&&a.currencyCode===b.currencyCode;}
export function emptyAdvanceAccount(scope:AdvanceScope):AdvanceAccount{
 return {...normalizeScope(scope),revision:0,balanceMinor:0,receivedMinor:0,allocatedMinor:0,refundedMinor:0,events:[]};
}
function normalizeCommand(c:AdvanceCommand):AdvanceCommand{
 const scope=normalizeScope(c);
 if(!["RECEIVE","ALLOCATE_TO_POSTED_SALE","REFUND_UNUSED"].includes(c.kind)||
    !Number.isSafeInteger(c.expectedRevision)||c.expectedRevision<0||
    !Number.isSafeInteger(c.amountMinor)||c.amountMinor<=0||
    typeof c.reason!=="string"||!c.reason.trim()||c.reason.trim().length>500||/[\u0000-\u001f\u007f]/.test(c.reason))throw new Error("Invalid advance command.");
 return {...scope,commandId:requireId(c.commandId),expectedRevision:c.expectedRevision,kind:c.kind,amountMinor:c.amountMinor,sourceId:requireId(c.sourceId),actorStaffId:requireId(c.actorStaffId),reason:c.reason.trim()};
}
function sameCommand(a:AdvanceCommand,b:AdvanceCommand){
 return equalScope(a,b)&&a.commandId===b.commandId&&a.expectedRevision===b.expectedRevision&&a.kind===b.kind&&a.amountMinor===b.amountMinor&&a.sourceId===b.sourceId&&a.actorStaffId===b.actorStaffId&&a.reason===b.reason;
}
function append(account:AdvanceAccount,cmd:AdvanceCommand):AdvanceAccount{
 if(!equalScope(account,cmd))throw new Error("Advance belongs to another customer, branch or currency.");
 if(cmd.expectedRevision!==account.revision)throw new Error("Advance revision conflict.");
 if(account.events.some(e=>e.sourceId===cmd.sourceId))throw new Error("Financial evidence already consumed.");
 const receives=cmd.kind==="RECEIVE";
 const receivedMinor=checked(account.receivedMinor+(receives?cmd.amountMinor:0));
 const allocatedMinor=checked(account.allocatedMinor+(cmd.kind==="ALLOCATE_TO_POSTED_SALE"?cmd.amountMinor:0));
 const refundedMinor=checked(account.refundedMinor+(cmd.kind==="REFUND_UNUSED"?cmd.amountMinor:0));
 const balanceMinor=checked(receivedMinor-allocatedMinor-refundedMinor);
 const revision=checked(account.revision+1);
 const event:AdvanceEvent={...cmd,revision,liabilityDeltaMinor:receives?cmd.amountMinor:-cmd.amountMinor,balanceAfterMinor:balanceMinor};
 return {...account,revision,balanceMinor,receivedMinor,allocatedMinor,refundedMinor,events:[...account.events,event]};
}
/** Rebuild from immutable events; do not trust a stored aggregate. */
export function restoreAdvanceAccount(scope:AdvanceScope,events:readonly AdvanceEvent[]):AdvanceAccount{
 if(events.length>10000)throw new Error("Advance history exceeds supported replay limit.");
 let account=emptyAdvanceAccount(scope);
 const commands=new Set<string>();
 for(const event of events){
  const cmd=normalizeCommand(event);
  if(commands.has(cmd.commandId))throw new Error("Duplicate advance command in history.");
  commands.add(cmd.commandId);
  account=append(account,cmd);
  const canonical=account.events.at(-1)!;
  if(event.revision!==canonical.revision||event.liabilityDeltaMinor!==canonical.liabilityDeltaMinor||event.balanceAfterMinor!==canonical.balanceAfterMinor)throw new Error("Advance history is inconsistent.");
 }
 return account;
}
export function applyAdvanceCommand(account:AdvanceAccount,command:AdvanceCommand){
 const base=restoreAdvanceAccount(account,account.events),cmd=normalizeCommand(command);
 if(base.revision!==account.revision||base.balanceMinor!==account.balanceMinor||base.receivedMinor!==account.receivedMinor||base.allocatedMinor!==account.allocatedMinor||base.refundedMinor!==account.refundedMinor)throw new Error("Advance aggregate does not match its history.");
 if(!equalScope(base,cmd))throw new Error("Advance belongs to another customer, branch or currency.");
 const prior=base.events.find(e=>e.commandId===cmd.commandId);
 if(prior){
  if(!sameCommand(prior,cmd))throw new Error("Advance command identity conflict.");
  return {account:base,event:prior,replayed:true};
 }
 if(base.events.length>=10000)throw new Error("Advance history exceeds supported replay limit.");
 const next=append(base,cmd);
 return {account:next,event:next.events.at(-1)!,replayed:false};
}
