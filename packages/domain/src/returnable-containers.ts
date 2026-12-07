export type ContainerKind="ISSUE"|"RETURN_USABLE"|"RETURN_DAMAGED"|"ADD_USABLE"|"RETIRE_DAMAGED";
export type ContainerBalance={total:number;usable:number;outstanding:number;damaged:number};
const valid=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=1000000;
export function applyContainerCount(b:ContainerBalance,kind:ContainerKind,quantity:number,customerOutstanding:number){
 if(![b.total,b.usable,b.outstanding,b.damaged,customerOutstanding].every(valid)||b.total!==b.usable+b.outstanding+b.damaged||customerOutstanding>b.outstanding||!valid(quantity)||quantity===0)throw Error("Invalid physical count");
 const next={...b};let held=customerOutstanding;
 switch(kind){
  case "ISSUE":next.usable-=quantity;next.outstanding+=quantity;held+=quantity;break;
  case "RETURN_USABLE":next.usable+=quantity;next.outstanding-=quantity;held-=quantity;break;
  case "RETURN_DAMAGED":next.damaged+=quantity;next.outstanding-=quantity;held-=quantity;break;
  case "ADD_USABLE":next.usable+=quantity;next.total+=quantity;break;
  case "RETIRE_DAMAGED":next.damaged-=quantity;next.total-=quantity;break;
  default:throw Error("Unsupported container movement");
 }
 if(![next.total,next.usable,next.outstanding,next.damaged,held].every(valid)||next.total!==next.usable+next.outstanding+next.damaged||held>next.outstanding)throw Error("Insufficient physical count or customer custody");
 return {balance:next,customerOutstanding:held};
}
