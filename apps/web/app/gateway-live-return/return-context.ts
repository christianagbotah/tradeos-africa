/** Provider redirects are navigation hints, never payment evidence. */
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type HostedReturnContext={saleId:string};
export function readHostedReturn(search:string):HostedReturnContext|null{
 if(search.length>2048)return null;
 const q=new URLSearchParams(search),id=q.get("sale");
 if(!id||!UUID.test(id)||q.getAll("sale").length!==1)return null;
 return {saleId:id};
}
