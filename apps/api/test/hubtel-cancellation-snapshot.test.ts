import {describe,it,expect} from "vitest";
import {getHubtelCancellationPreflight} from "../src/commerce/hubtel-pos-cancellation-preflight.js";
import type {DatabasePool} from "../src/db.js";

describe("Hubtel cancellation evidence snapshot",()=>{
 it("reads every source in the same read-only repeatable-read transaction without authorizing reversal",async()=>{
  const statements:string[]=[];let released=false;
  const saleId="00000000-0000-4000-8000-000000000001",businessId="00000000-0000-4000-8000-000000000002",branchId="00000000-0000-4000-8000-000000000003";
  const tx={release(){released=true;},async query(sql:string){
   statements.push(sql);
   if(sql.includes("FROM hubtel_sale_checkout_attempts"))return {rows:[{sale_id:saleId,branch_id:branchId,sale_status:"OPEN",payment_status:"PENDING",attempt_state:"READY",amount_minor:"1000",currency_code:"GHS",created_at:new Date()}]};
   if(sql.includes("FROM sale_lines"))return {rows:[{id:"line",item_kind:"SERVICE",item_name_snapshot:"Service",stock_quantity:null,stock_unit_code:null,line_cost_minor:"0"}]};
   return {rows:[]};
  }};
  const pool={async connect(){return tx;},query(){throw Error("Read escaped snapshot");}} as unknown as DatabasePool;
  const result=await getHubtelCancellationPreflight(pool,{businessId,saleId});
  expect(statements[0]).toBe("BEGIN");expect(statements[1]).toBe("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  expect(statements.some(q=>q.includes("FROM hubtel_pos_cancellation_investigations"))).toBe(true);
  expect(statements.at(-1)).toBe("COMMIT");expect(released).toBe(true);
  expect(result.canReleaseStock).toBe(false);expect(result.permission).toBe("REVIEW_ONLY");expect(result.blockers).toContain("HUBTEL_PAYMENT_FINALITY_NOT_ESTABLISHED");
 });
 it("never describes missing sale lines as complete evidence",async()=>{
  const saleId="00000000-0000-4000-8000-000000000001",businessId="00000000-0000-4000-8000-000000000002";
  const pool={async connect(){return {release(){},async query(sql:string){
   if(sql.includes("FROM hubtel_sale_checkout_attempts"))return {rows:[{sale_id:saleId,branch_id:"branch",sale_status:"OPEN",payment_status:"PENDING",attempt_state:"READY",amount_minor:"1000",currency_code:"GHS",created_at:new Date()}]};
   return {rows:[]};
  }};}} as unknown as DatabasePool;
  const result=await getHubtelCancellationPreflight(pool,{businessId,saleId});
  expect(result.costEvidenceComplete).toBe(false);expect(result.blockers).toContain("SALE_LINES_MISSING");expect(result.canReleaseStock).toBe(false);
 });
 it("rolls back and releases the connection on evidence failure",async()=>{
  const statements:string[]=[];let released=false;
  const pool={async connect(){return {release(){released=true;},async query(sql:string){statements.push(sql);if(sql.includes("FROM hubtel_sale_checkout_attempts"))throw Error("snapshot failed");return {rows:[]};}};}} as unknown as DatabasePool;
  await expect(getHubtelCancellationPreflight(pool,{businessId:"00000000-0000-4000-8000-000000000002",saleId:"00000000-0000-4000-8000-000000000001"})).rejects.toThrow("snapshot failed");
  expect(statements.at(-1)).toBe("ROLLBACK");expect(released).toBe(true);
 });
});
