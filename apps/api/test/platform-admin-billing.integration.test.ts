import {randomUUID} from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth/security.js";
import { createPool } from "../src/db.js";
import {
  recordProviderPayment,
  recordProviderRefund,
} from "../src/platform-admin/billing-service.js";

process.env.DATABASE_URL ??= "postgresql://tradeos:tradeos@127.0.0.1:5432/tradeos_ci";
const pool = createPool();
const app = buildApp(pool);
const PASSWORD = "admin-password-123";

beforeAll(async () => { await app.ready(); });
beforeEach(async () => {
  await pool.query(`TRUNCATE TABLE
    subscription_payment_refunds,subscription_payments,subscription_invoices,
    platform_admin_sessions,platform_audit_events,business_subscriptions,
    plan_entitlements,subscription_plans,platform_users,payments,cashbook_entries,businesses
    CASCADE`);
});
afterAll(async () => { await app.close(); await pool.end(); });

describe("System Admin SaaS billing ledger", () => {
  it("persists dedicated billing tables and never reuses tenant payment ledgers", async () => {
    const tables = await pool.query<{ invoices: string | null; payments: string | null; refunds: string | null }>(
      `SELECT to_regclass('subscription_invoices')::text AS invoices,
              to_regclass('subscription_payments')::text AS payments,
              to_regclass('subscription_payment_refunds')::text AS refunds`,
    );
    expect(tables.rows[0]).toEqual({
      invoices: "subscription_invoices",
      payments: "subscription_payments",
      refunds: "subscription_payment_refunds",
    });

    const fixture = await seedInvoice(10000);
    const tenantBefore = await tenantLedgerCounts();

    const first = await recordProviderPayment(pool, {
      businessId: fixture.businessId,
      invoiceId: fixture.invoiceId,
      amountMinor: 6000,
      currencyCode: "GHS",
      method: "MOMO",
      provider: "TESTPAY",
      providerEventReference: "evt-pay-1",
      providerTransactionReference: "txn-pay-1",
      status: "SUCCEEDED",
      receivedAt: "2026-10-16T04:00:00.000Z",
    });
    const replay = await recordProviderPayment(pool, {
      businessId: fixture.businessId,
      invoiceId: fixture.invoiceId,
      amountMinor: 6000,
      currencyCode: "GHS",
      method: "MOMO",
      provider: "TESTPAY",
      providerEventReference: "evt-pay-1",
      providerTransactionReference: "txn-pay-1",
      status: "SUCCEEDED",
      receivedAt: "2026-10-16T04:00:00.000Z",
    });
    expect(replay.id).toBe(first.id);
    expect(await count("subscription_payments")).toBe(1);

    let invoice = await invoiceState(fixture.invoiceId);
    expect(invoice).toMatchObject({ amount_paid_minor: "6000", status: "PARTIALLY_PAID" });

    await recordProviderPayment(pool, {
      businessId: fixture.businessId,
      invoiceId: fixture.invoiceId,
      amountMinor: 4000,
      currencyCode: "GHS",
      method: "BANK",
      provider: "TESTPAY",
      providerEventReference: "evt-pay-2",
      providerTransactionReference: "txn-pay-2",
      status: "SUCCEEDED",
      receivedAt: "2026-10-16T04:05:00.000Z",
    });
    invoice = await invoiceState(fixture.invoiceId);
    expect(invoice).toMatchObject({ amount_paid_minor: "10000", status: "PAID" });
    expect(await tenantLedgerCounts()).toEqual(tenantBefore);
  });

  it("appends refunds without rewriting the original payment amount and replays idempotently", async () => {
    const fixture = await seedInvoice(10000);
    const payment = await recordProviderPayment(pool, {
      businessId: fixture.businessId,
      invoiceId: fixture.invoiceId,
      amountMinor: 10000,
      currencyCode: "GHS",
      method: "MOMO",
      provider: "TESTPAY",
      providerEventReference: "evt-paid",
      providerTransactionReference: "txn-paid",
      status: "SUCCEEDED",
      receivedAt: "2026-10-16T04:00:00.000Z",
    });

    const refund = await recordProviderRefund(pool, {
      businessId: fixture.businessId,
      paymentId: payment.id,
      amountMinor: 2500,
      currencyCode: "GHS",
      provider: "TESTPAY",
      providerEventReference: "evt-refund-1",
      providerRefundReference: "refund-1",
      status: "SUCCEEDED",
      completedAt: "2026-10-16T04:10:00.000Z",
    });
    const replay = await recordProviderRefund(pool, {
      businessId: fixture.businessId,
      paymentId: payment.id,
      amountMinor: 2500,
      currencyCode: "GHS",
      provider: "TESTPAY",
      providerEventReference: "evt-refund-1",
      providerRefundReference: "refund-1",
      status: "SUCCEEDED",
      completedAt: "2026-10-16T04:10:00.000Z",
    });
    expect(replay.id).toBe(refund.id);
    expect(await count("subscription_payment_refunds")).toBe(1);

    const stored = await pool.query<{ amount_minor: string; status: string }>(
      "SELECT amount_minor::text,status FROM subscription_payments WHERE id=$1",
      [payment.id],
    );
    expect(stored.rows[0]).toEqual({ amount_minor: "10000", status: "PARTIALLY_REFUNDED" });
    expect(await invoiceState(fixture.invoiceId)).toMatchObject({ amount_paid_minor: "7500", status: "PARTIALLY_PAID" });
  });

  it("serves invoice/payment reads and keeps reconciliation writes billing-authorized", async () => {
    const fixture = await seedInvoice(7500);
    const payment = await recordProviderPayment(pool, {
      businessId: fixture.businessId,
      invoiceId: fixture.invoiceId,
      amountMinor: 7500,
      currencyCode: "GHS",
      method: "BANK",
      provider: "TESTPAY",
      providerEventReference: "evt-pending",
      providerTransactionReference: "txn-pending",
      status: "PENDING",
      receivedAt: "2026-10-16T04:00:00.000Z",
    });

    const supportCookie = await adminCookieFor("support-billing@tradeos.test", "SUPPORT");
    const forbidden = await app.inject({
      method: "POST",
      url: `/api/admin/billing/payments/${payment.id}/reconcile`,
      headers: jsonHeaders(supportCookie),
      payload: { status: "SUCCEEDED", reason: "Support must not settle money" },
    });
    expect(forbidden.statusCode, forbidden.body).toBe(403);
    expect(forbidden.json<{ error: string }>().error).toBe("ADMIN_BILLING_WRITE_FORBIDDEN");

    const billingCookie = await adminCookieFor("billing-ledger@tradeos.test", "BILLING");
    const reconciled = await app.inject({
      method: "POST",
      url: `/api/admin/billing/payments/${payment.id}/reconcile`,
      headers: jsonHeaders(billingCookie),
      payload: { status: "SUCCEEDED", reason: "Provider settlement confirmed" },
    });
    expect(reconciled.statusCode, reconciled.body).toBe(200);
    expect(reconciled.json<{ payment: { status: string; reconciledAt: string | null } }>().payment).toMatchObject({
      status: "SUCCEEDED",
      reconciledAt: expect.any(String),
    });

    const invoices = await app.inject({ method: "GET", url: "/api/admin/billing/invoices", headers: cookieHeader(billingCookie) });
    expect(invoices.statusCode, invoices.body).toBe(200);
    expect(invoices.json<{ invoices: any[] }>().invoices).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: fixture.invoiceId, amountPaidMinor: 7500, status: "PAID" }),
    ]));

    const detail = await app.inject({ method: "GET", url: `/api/admin/billing/invoices/${fixture.invoiceId}`, headers: cookieHeader(billingCookie) });
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.json<{ invoice: { id: string } }>().invoice.id).toBe(fixture.invoiceId);

    const payments = await app.inject({ method: "GET", url: "/api/admin/billing/payments", headers: cookieHeader(billingCookie) });
    expect(payments.statusCode, payments.body).toBe(200);
    expect(payments.json<{ payments: any[] }>().payments).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: payment.id, status: "SUCCEEDED", amountMinor: 7500 }),
    ]));
  });

  it("reviews overlapping subscription periods without issuing invoices or accepting support access", async () => {
    const fixture = await seedInvoice(5000);
    const cookie = await adminCookieFor("review-billing@tradeos.test", "BILLING");
    const response = await app.inject({method:"GET",url:"/api/admin/billing/readiness",headers:cookieHeader(cookie)});
    expect(response.statusCode,response.body).toBe(200);
    expect(response.json().subscriptions).toEqual(expect.arrayContaining([
      expect.objectContaining({subscriptionId:fixture.subscriptionId,reviewStatus:"OVERLAPPING_INVOICE",currentPlanPrice:{currencyCode:"GHS",minorUnits:"5000"}})
    ]));
    const support = await adminCookieFor("review-support@tradeos.test", "SUPPORT");
    expect((await app.inject({method:"GET",url:"/api/admin/billing/readiness",headers:cookieHeader(support)})).statusCode).toBe(403);
    expect((await app.inject({method:"GET",url:"/api/admin/billing/readiness"})).statusCode).toBe(401);
    expect((await pool.query("SELECT count(*)::int AS count FROM subscription_invoices WHERE subscription_id=$1",[fixture.subscriptionId])).rows[0].count).toBe(1);
    expect(await count("subscription_payments")).toBe(0);
  });

  it("prepares one internal draft for an explicitly reviewed period, with replay and overlap protection",async()=>{
    const fixture=await seedInvoice(5000);
    await pool.query("UPDATE subscription_invoices SET status='VOID' WHERE id=$1",[fixture.invoiceId]);
    const cookie=await adminCookieFor("draft-billing@tradeos.test","BILLING");
    const response=await app.inject({method:"GET",url:"/api/admin/billing/readiness",headers:cookieHeader(cookie)});
    const row=response.json().subscriptions.find((s:{subscriptionId:string})=>s.subscriptionId===fixture.subscriptionId);
    const payload={requestId:randomUUID(),subscriptionVersion:row.subscriptionVersion,planVersion:row.planVersion,currencyCode:"GHS",subtotal:"50.00",tax:"2.50",dueDate:new Date(Date.now()+7*86400000).toISOString().slice(0,10),reviewReference:"Approved test pricing and tax review",reason:"Prepare reviewed invoice"};
    const url=`/api/admin/billing/subscriptions/${fixture.subscriptionId}/draft`;
    const submit=(body:typeof payload,who=cookie)=>app.inject({method:"POST",url,headers:jsonHeaders(who),payload:body});
    const support=await adminCookieFor("draft-support@tradeos.test","SUPPORT");
    expect((await submit(payload,support)).statusCode).toBe(403);
    expect((await submit({...payload,tax:"2.501"})).statusCode).toBe(400);
    expect((await submit({...payload,subscriptionVersion:"stale"})).statusCode).toBe(409);
    const results=await Promise.all([submit(payload),submit({...payload,requestId:randomUUID()})]);
    expect(results.map(r=>r.statusCode).sort()).toEqual([201,409]);
    const created=results.find(r=>r.statusCode===201)!.json();
    expect((await pool.query("SELECT i.period_start=s.current_period_starts_at AND i.period_end=s.current_period_ends_at AS exact FROM subscription_invoices i JOIN business_subscriptions s ON s.id=i.subscription_id WHERE i.id=$1",[created.invoiceId])).rows[0].exact).toBe(true);
    const original={...payload,requestId:created.invoiceId};
    const replay=await submit(original);expect(replay.statusCode,replay.body).toBe(200);
    expect(replay.json()).toMatchObject({invoiceId:created.invoiceId,created:false,status:"DRAFT"});
    expect((await submit({...original,tax:"2.51"})).statusCode).toBe(409);
    expect((await pool.query("SELECT total_minor::text,status,amount_paid_minor::text FROM subscription_invoices WHERE id=$1",[created.invoiceId])).rows[0]).toEqual({total_minor:"5250",status:"DRAFT",amount_paid_minor:"0"});
    expect(await count("subscription_payments")).toBe(0);
    expect((await pool.query("SELECT count(*)::int AS n FROM platform_audit_events WHERE entity_id=$1 AND event_type='SUBSCRIPTION_DRAFT_PREPARED'",[created.invoiceId])).rows[0].n).toBe(1);
    await expect(recordProviderPayment(pool,{businessId:fixture.businessId,invoiceId:created.invoiceId,amountMinor:5250,currencyCode:"GHS",method:"MOMO",provider:"TESTPAY",providerEventReference:"draft-pay",providerTransactionReference:"draft-pay",status:"SUCCEEDED",receivedAt:new Date().toISOString()})).rejects.toMatchObject({code:"ADMIN_INVOICE_NOT_COLLECTIBLE"});
    const reviewUrl=`/api/admin/billing/invoices/${created.invoiceId}/draft-review`;
    const review=await app.inject({method:"GET",url:reviewUrl,headers:cookieHeader(cookie)});
    expect(review.statusCode,review.body).toBe(200);
    expect(review.json()).toMatchObject({preparedByCurrentUser:true,total:"₵ 52.50",pricingReference:payload.reviewReference});
    const reviewCookie=await adminCookieFor("draft-reviewer@tradeos.test","BILLING");
    const decisionUrl=`/api/admin/billing/invoices/${created.invoiceId}/draft-decision`;
    const decision={decision:"ISSUE",confirmed:true,reason:"Independent approved commercial review",expectedUpdatedAt:review.json().expectedUpdatedAt};
    const decide=(body:typeof decision,who=reviewCookie)=>app.inject({method:"POST",url:decisionUrl,headers:jsonHeaders(who),payload:body});
    expect((await decide(decision,cookie)).statusCode).toBe(403);
    expect((await decide(decision,support)).statusCode).toBe(403);
    expect((await decide({...decision,confirmed:false})).statusCode).toBe(400);
    const issued=await decide(decision);
    expect(issued.statusCode,issued.body).toBe(200);
    expect(issued.json()).toMatchObject({status:"OPEN",applied:true});
    expect((await decide(decision)).json()).toMatchObject({status:"OPEN",applied:false});
    expect(await invoiceState(created.invoiceId)).toMatchObject({status:"OPEN",amount_paid_minor:"0"});
    expect(await count("subscription_payments")).toBe(0);
  });

  it("requires exact period and posted settlement evidence for a renewal review",async()=>{
    const fixture=await seedInvoice(5000);
    await pool.query("UPDATE business_subscriptions SET current_period_starts_at=date_trunc('second',now())-interval '1 day 1 month'+interval '123 microseconds',current_period_ends_at=date_trunc('second',now())-interval '1 day'+interval '123 microseconds' WHERE id=$1",[fixture.subscriptionId]);
    await pool.query("UPDATE subscription_invoices i SET period_start=s.current_period_starts_at,period_end=s.current_period_ends_at FROM business_subscriptions s WHERE s.id=i.subscription_id AND i.id=$1",[fixture.invoiceId]);
    const cookie=await adminCookieFor("renewal-billing@tradeos.test","BILLING");
    const url=`/api/admin/billing/subscriptions/${fixture.subscriptionId}/renewal-review`;
    const inspect=async()=>{const r=await app.inject({method:"GET",url,headers:cookieHeader(cookie)});expect(r.statusCode,r.body).toBe(200);return r.json();};
    expect(await inspect()).toMatchObject({decision:"CURRENT_PERIOD_REVIEW",current:{status:"UNSETTLED"},next:{status:"MISSING"}});
    await pool.query("UPDATE subscription_invoices SET status='PAID',amount_paid_minor=5000,paid_at=now() WHERE id=$1",[fixture.invoiceId]);
    expect((await inspect()).current.status).toBe("INTEGRITY_REVIEW");
    await pool.query("UPDATE subscription_invoices SET status='OPEN',amount_paid_minor=0,paid_at=NULL WHERE id=$1",[fixture.invoiceId]);
    await recordProviderPayment(pool,{businessId:fixture.businessId,invoiceId:fixture.invoiceId,amountMinor:5000,currencyCode:"GHS",method:"MOMO",provider:"TESTPAY",providerEventReference:"renewal-current",providerTransactionReference:"renewal-current",status:"SUCCEEDED",receivedAt:new Date().toISOString()});
    expect(await inspect()).toMatchObject({decision:"NEXT_INVOICE_REQUIRED",current:{status:"SETTLED"},next:{status:"MISSING"}});
    const renewalReview=await inspect();
    const context=renewalReview.draftContext;
    expect(context).toMatchObject({subscriptionId:fixture.subscriptionId});
    const requestId=randomUUID(),draftPayload={periodKind:"NEXT",requestId,subscriptionVersion:context.subscriptionVersion,planVersion:context.planVersion,currencyCode:"GHS",subtotal:"50.00",tax:"0",dueDate:new Date(Date.now()+7*86400000).toISOString().slice(0,10),reviewReference:"Approved next period and explicit tax review",reason:"Prepare renewal invoice"};
    const created=await app.inject({method:"POST",url:`/api/admin/billing/subscriptions/${fixture.subscriptionId}/draft`,headers:jsonHeaders(cookie),payload:draftPayload});
    expect(created.statusCode,created.body).toBe(201);
    const next=created.json().invoiceId;
    expect(await inspect()).toMatchObject({decision:"NEXT_PERIOD_REVIEW",next:{status:"UNISSUED"}});
    const reviewer=await adminCookieFor("renewal-invoice-reviewer@tradeos.test","BILLING");
    const draftReview=await app.inject({method:"GET",url:`/api/admin/billing/invoices/${next}/draft-review`,headers:cookieHeader(reviewer)});
    expect(draftReview.statusCode,draftReview.body).toBe(200);
    const issued=await app.inject({method:"POST",url:`/api/admin/billing/invoices/${next}/draft-decision`,headers:jsonHeaders(reviewer),payload:{decision:"ISSUE",expectedUpdatedAt:draftReview.json().expectedUpdatedAt,confirmed:true,reason:"Approve reviewed renewal invoice"}});
    expect(issued.statusCode,issued.body).toBe(200);
    expect(await inspect()).toMatchObject({decision:"NEXT_PERIOD_REVIEW",next:{status:"UNSETTLED"}});
    const paid=await recordProviderPayment(pool,{businessId:fixture.businessId,invoiceId:next,amountMinor:5000,currencyCode:"GHS",method:"MOMO",provider:"TESTPAY",providerEventReference:"renewal-next",providerTransactionReference:"renewal-next",status:"SUCCEEDED",receivedAt:new Date().toISOString()});
    const settled=await inspect();
    expect(settled).toMatchObject({decision:"SETTLED_RENEWAL_REVIEW",current:{status:"SETTLED"},next:{status:"SETTLED"}});
    const renewalUrl=`/api/admin/billing/subscriptions/${fixture.subscriptionId}/renew`;
    const renew=(context:Record<string,unknown>,who=cookie,confirmed=true)=>app.inject({method:"POST",url:renewalUrl,headers:jsonHeaders(who),payload:{...context,confirmed,reason:"Activate fully reconciled successor"}});
    expect(settled.renewalContext).toMatchObject({currentInvoiceId:fixture.invoiceId,nextInvoiceId:next});
    expect((await renew(settled.renewalContext,cookie,false)).statusCode).toBe(400);
    await recordProviderRefund(pool,{businessId:fixture.businessId,paymentId:paid.id,amountMinor:500,currencyCode:"GHS",provider:"TESTPAY",providerEventReference:"renewal-refund",providerRefundReference:"renewal-refund",status:"SUCCEEDED",completedAt:new Date().toISOString()});
    expect(await inspect()).toMatchObject({decision:"NEXT_PERIOD_REVIEW",next:{status:"UNSETTLED"}});
    const support=await adminCookieFor("renewal-support@tradeos.test","SUPPORT");
    expect((await app.inject({method:"GET",url,headers:cookieHeader(support)})).statusCode).toBe(403);
    expect((await renew(settled.renewalContext,support)).statusCode).toBe(403);
    expect((await renew(settled.renewalContext)).statusCode).toBe(409);
    expect((await pool.query("SELECT current_period_ends_at<=now() AS not_renewed FROM business_subscriptions WHERE id=$1",[fixture.subscriptionId])).rows[0].not_renewed).toBe(true);
    await recordProviderPayment(pool,{businessId:fixture.businessId,invoiceId:next,amountMinor:500,currencyCode:"GHS",method:"MOMO",provider:"TESTPAY",providerEventReference:"renewal-topup",providerTransactionReference:"renewal-topup",status:"SUCCEEDED",receivedAt:new Date().toISOString()});
    expect((await renew(settled.renewalContext)).statusCode).toBe(409);
    const fresh=await inspect();
    expect(fresh.decision).toBe("SETTLED_RENEWAL_REVIEW");
    const outcomes=await Promise.all([renew(fresh.renewalContext),renew(fresh.renewalContext)]);
    expect(outcomes.map(r=>r.statusCode),outcomes.map(r=>r.body).join("\n")).toEqual([200,200]);
    expect(outcomes.map(r=>r.json().applied).sort()).toEqual([false,true]);
    expect((await pool.query("SELECT s.current_period_starts_at=i.period_start AND s.current_period_ends_at=i.period_end AS exact,s.status FROM business_subscriptions s JOIN subscription_invoices i ON i.subscription_id=s.id WHERE s.id=$1 AND i.id=$2",[fixture.subscriptionId,next])).rows[0]).toEqual({exact:true,status:"ACTIVE"});
    expect(await count("subscription_payments")).toBe(3);
    expect((await pool.query("SELECT count(*)::int AS n FROM platform_audit_events WHERE entity_id=$1 AND event_type='SUBSCRIPTION_RENEWED_FROM_SETTLEMENT'",[fixture.subscriptionId])).rows[0].n).toBe(1);
  });

  it("converts only a separately approved, settled first paid trial period",async()=>{
    const fixture=await seedInvoice(5000);
    await pool.query("UPDATE subscription_invoices SET status='VOID' WHERE id=$1",[fixture.invoiceId]);
    await pool.query("UPDATE business_subscriptions SET status='TRIALING',current_period_starts_at=NULL,current_period_ends_at=NULL,trial_ends_at=date_trunc('second',now())-interval '1 day'+interval '123 microseconds' WHERE id=$1",[fixture.subscriptionId]);
    const cookie=await adminCookieFor("trial-paid@tradeos.test","BILLING");
    const reviewer=await adminCookieFor("trial-paid-review@tradeos.test","BILLING");
    const base=`/api/admin/billing/subscriptions/${fixture.subscriptionId}`;
    const inspect=async()=>{const r=await app.inject({method:"GET",url:base+"/trial-conversion-review",headers:cookieHeader(cookie)});expect(r.statusCode,r.body).toBe(200);return r.json();};
    const before=await inspect();expect(before.decision).toBe("FIRST_INVOICE_REQUIRED");
    const c=before.draftContext;
    const draft=await app.inject({method:"POST",url:base+"/draft",headers:jsonHeaders(cookie),payload:{periodKind:"TRIAL_FIRST",requestId:randomUUID(),subscriptionVersion:c.subscriptionVersion,planVersion:c.planVersion,currencyCode:"GHS",subtotal:"50.00",tax:"0",dueDate:new Date(Date.now()+7*86400000).toISOString().slice(0,10),reviewReference:"Approved first paid period and tax",reason:"Prepare agreed paid trial conversion"}});
    expect(draft.statusCode,draft.body).toBe(201);
    const invoiceId=draft.json().invoiceId;
    expect((await inspect()).invoice.status).toBe("UNISSUED");
    const review=await app.inject({method:"GET",url:`/api/admin/billing/invoices/${invoiceId}/draft-review`,headers:cookieHeader(reviewer)});
    expect(review.statusCode,review.body).toBe(200);
    const issued=await app.inject({method:"POST",url:`/api/admin/billing/invoices/${invoiceId}/draft-decision`,headers:jsonHeaders(reviewer),payload:{decision:"ISSUE",expectedUpdatedAt:review.json().expectedUpdatedAt,confirmed:true,reason:"Independent trial commercial approval"}});
    expect(issued.statusCode,issued.body).toBe(200);
    expect((await inspect()).decision).toBe("FIRST_INVOICE_REVIEW");
    await recordProviderPayment(pool,{businessId:fixture.businessId,invoiceId,amountMinor:5000,currencyCode:"GHS",method:"MOMO",provider:"TESTPAY",providerEventReference:"trial-paid-event",providerTransactionReference:"trial-paid-txn",status:"SUCCEEDED",receivedAt:new Date().toISOString()});
    const settled=await inspect();expect(settled.decision).toBe("READY_FOR_ACTIVATION");
    const activate=(confirmed:boolean)=>app.inject({method:"POST",url:base+"/activate-paid-trial",headers:jsonHeaders(cookie),payload:{...settled.activationContext,confirmed,reason:"Activate agreed settled first paid period"}});
    expect((await activate(false)).statusCode).toBe(400);
    const results=await Promise.all([activate(true),activate(true)]);
    expect(results.map(r=>r.statusCode),results.map(r=>r.body).join("\n")).toEqual([200,200]);
    expect(results.map(r=>r.json().applied).sort()).toEqual([false,true]);
    expect((await pool.query("SELECT s.status,s.trial_ends_at=s.current_period_starts_at AND s.current_period_starts_at=i.period_start AND s.current_period_ends_at=i.period_end AS exact FROM business_subscriptions s JOIN subscription_invoices i ON i.subscription_id=s.id WHERE s.id=$1 AND i.id=$2",[fixture.subscriptionId,invoiceId])).rows[0]).toEqual({status:"ACTIVE",exact:true});
    expect(await count("subscription_payments")).toBe(1);
  });

  it("lists bounded billing attention with due, draft and refund evidence without mutating records",async()=>{
    const f=await seedInvoice(5000);
    const cookie=await adminCookieFor("attention-billing@tradeos.test","BILLING");
    const url="/api/admin/billing/attention";
    await pool.query("UPDATE business_subscriptions SET current_period_starts_at=now()-interval '20 days',current_period_ends_at=now()+interval '2 days' WHERE id=$1",[f.subscriptionId]);
    await pool.query("UPDATE subscription_invoices SET due_at=now()-interval '1 day',period_start=now()-interval '20 days',period_end=now()+interval '2 days' WHERE id=$1",[f.invoiceId]);
    const inspect=async()=>{const r=await app.inject({method:"GET",url,headers:cookieHeader(cookie)});expect(r.statusCode,r.body).toBe(200);expect(r.headers["cache-control"]).toBe("no-store");return r.json();};
    expect((await inspect()).items).toEqual(expect.arrayContaining([expect.objectContaining({subscriptionId:f.subscriptionId,renewalReview:true,overdueInvoiceCount:1})]));
    const paid=await recordProviderPayment(pool,{businessId:f.businessId,invoiceId:f.invoiceId,amountMinor:5000,currencyCode:"GHS",method:"MOMO",provider:"TESTPAY",providerEventReference:"attention-paid",providerTransactionReference:"attention-paid",status:"SUCCEEDED",receivedAt:new Date().toISOString()});
    await recordProviderRefund(pool,{businessId:f.businessId,paymentId:paid.id,amountMinor:500,currencyCode:"GHS",provider:"TESTPAY",providerEventReference:"attention-refund",providerRefundReference:"attention-refund",status:"SUCCEEDED",completedAt:new Date().toISOString()});
    expect((await inspect()).items).toEqual(expect.arrayContaining([expect.objectContaining({subscriptionId:f.subscriptionId,refundedCurrentInvoiceCount:1,overdueInvoiceCount:1})]));
    await pool.query(`WITH added AS (
      INSERT INTO businesses(name,business_type,country_code,currency_code,status)
      SELECT 'Queue tenant '||g,'RETAIL','GH','GHS','ACTIVE' FROM generate_series(1,51) g RETURNING id
     ) INSERT INTO business_subscriptions(business_id,plan_id,status,trial_ends_at)
     SELECT added.id,s.plan_id,'TRIALING',now()+interval '1 day' FROM added CROSS JOIN business_subscriptions s WHERE s.id=$1`,[f.subscriptionId]);
    const page=await inspect();expect(page.items).toHaveLength(50);expect(page.nextCursor).toEqual(expect.any(String));
    const tail=await app.inject({method:"GET",url:url+"?after="+page.nextCursor,headers:cookieHeader(cookie)});
    expect(tail.statusCode,tail.body).toBe(200);
    expect(tail.json().items).toHaveLength(2);expect(tail.json().nextCursor).toBeNull();
    expect(new Set([...page.items,...tail.json().items].map((i:any)=>i.subscriptionId)).size).toBe(52);
    const support=await adminCookieFor("attention-support@tradeos.test","SUPPORT");
    expect((await app.inject({method:"GET",url,headers:cookieHeader(support)})).statusCode).toBe(403);
    expect((await app.inject({method:"GET",url:url+"?after=invalid",headers:cookieHeader(cookie)})).statusCode).toBe(400);
    expect(await count("subscription_payments")).toBe(1);
  });

  it("previews a reviewed same-currency plan adjustment without changing the plan or ledger",async()=>{
    const f=await seedInvoice(5000);
    const cookie=await adminCookieFor("proration-billing@tradeos.test","BILLING");
    const target=(await pool.query<{id:string}>(`INSERT INTO subscription_plans(code,name,currency_code,amount_minor,billing_interval,is_active,is_public)
     VALUES('PRORATE','Replacement','GHS',7000,'MONTHLY',true,false) RETURNING id`)).rows[0]!.id;
    await pool.query("UPDATE subscription_invoices SET status='VOID' WHERE id=$1",[f.invoiceId]);
    const readiness=await app.inject({method:"GET",url:"/api/admin/billing/readiness",headers:cookieHeader(cookie)});
    const c=readiness.json().subscriptions.find((s:any)=>s.subscriptionId===f.subscriptionId);
    const base=`/api/admin/billing/subscriptions/${f.subscriptionId}`;
    const draft=await app.inject({method:"POST",url:base+"/draft",headers:jsonHeaders(cookie),payload:{requestId:randomUUID(),subscriptionVersion:c.subscriptionVersion,planVersion:c.planVersion,currencyCode:"GHS",subtotal:"50",tax:"0",dueDate:new Date(Date.now()+7*86400000).toISOString().slice(0,10),reviewReference:"Approved base price and tax",reason:"Prepare base invoice"}});
    expect(draft.statusCode,draft.body).toBe(201);
    const id=draft.json().invoiceId;
    const reviewer=await adminCookieFor("proration-reviewer@tradeos.test","BILLING");
    const review=await app.inject({method:"GET",url:`/api/admin/billing/invoices/${id}/draft-review`,headers:cookieHeader(reviewer)});
    expect(review.statusCode,review.body).toBe(200);
    const issued=await app.inject({method:"POST",url:`/api/admin/billing/invoices/${id}/draft-decision`,headers:jsonHeaders(reviewer),payload:{decision:"ISSUE",confirmed:true,expectedUpdatedAt:review.json().expectedUpdatedAt,reason:"Approve base invoice"}});
    expect(issued.statusCode,issued.body).toBe(200);
    const url=base+"/plan-change-preview?targetPlanId="+target;
    const inspect=async()=>{const r=await app.inject({method:"GET",url,headers:cookieHeader(cookie)});expect(r.statusCode,r.body).toBe(200);return r.json();};
    expect((await inspect()).decision).toBe("CURRENT_SETTLEMENT_REVIEW");
    await recordProviderPayment(pool,{businessId:f.businessId,invoiceId:id,amountMinor:5000,currencyCode:"GHS",method:"MOMO",provider:"TESTPAY",providerEventReference:"prorate-paid",providerTransactionReference:"prorate-paid",status:"SUCCEEDED",receivedAt:new Date().toISOString()});
    const result=await inspect();expect(result).toMatchObject({decision:"INDICATIVE_PREVIEW",estimate:{currencyCode:"GHS",recordedSubtotalMinor:5000,catalogSubtotalMinor:7000}});
    expect(result.estimate.deltaMinor).toBe(result.estimate.chargeMinor-result.estimate.creditMinor);
    expect(result.estimate.deltaMinor).toBeGreaterThan(0);
    const denied=await app.inject({method:"PATCH",url:`/api/admin/subscriptions/${f.subscriptionId}`,headers:jsonHeaders(cookie),payload:{action:"CHANGE_PLAN",planId:target,expectedUpdatedAt:c.subscriptionVersion,reason:"Unsafe direct change"}});
    expect(denied.statusCode,denied.body).toBe(409);
    expect(denied.json().error).toBe("ADMIN_PLAN_CHANGE_BILLING_REVIEW_REQUIRED");
    expect((await pool.query("SELECT plan_id<>$2 AS unchanged FROM business_subscriptions WHERE id=$1",[f.subscriptionId,target])).rows[0].unchanged).toBe(true);
    expect(await count("subscription_payments")).toBe(1);
    expect(await count("subscription_invoices")).toBe(2);
  });

  it("rejects divergent provider replays instead of silently changing money", async () => {
    const fixture = await seedInvoice(5000);
    await recordProviderPayment(pool, {
      businessId: fixture.businessId,
      invoiceId: fixture.invoiceId,
      amountMinor: 5000,
      currencyCode: "GHS",
      method: "MOMO",
      provider: "TESTPAY",
      providerEventReference: "evt-conflict",
      providerTransactionReference: "txn-conflict",
      status: "SUCCEEDED",
      receivedAt: "2026-10-16T04:00:00.000Z",
    });
    await expect(recordProviderPayment(pool, {
      businessId: fixture.businessId,
      invoiceId: fixture.invoiceId,
      amountMinor: 4000,
      currencyCode: "GHS",
      method: "MOMO",
      provider: "TESTPAY",
      providerEventReference: "evt-conflict",
      providerTransactionReference: "txn-conflict",
      status: "SUCCEEDED",
      receivedAt: "2026-10-16T04:00:00.000Z",
    })).rejects.toMatchObject({ code: "ADMIN_BILLING_IDEMPOTENCY_CONFLICT", statusCode: 409 });
    expect(await count("subscription_payments")).toBe(1);
    expect(await invoiceState(fixture.invoiceId)).toMatchObject({ amount_paid_minor: "5000", status: "PAID" });
  });
});

async function seedInvoice(totalMinor: number) {
  const business = await pool.query<{ id: string }>(
    `INSERT INTO businesses(name,business_type,country_code,currency_code,timezone,status)
     VALUES('Billing Tenant','RETAIL','GH','GHS','Africa/Accra','ACTIVE') RETURNING id`,
  );
  const businessId = business.rows[0]!.id;
  const plan = await pool.query<{ id: string }>(
    `INSERT INTO subscription_plans(code,name,currency_code,amount_minor,billing_interval,trial_days,is_public,is_active)
     VALUES($1,'Billing Plan','GHS',$2,'MONTHLY',0,false,true) RETURNING id`,
    [`BILL_${Math.random().toString(16).slice(2)}`, totalMinor],
  );
  const subscription = await pool.query<{ id: string }>(
    `INSERT INTO business_subscriptions(business_id,plan_id,status,current_period_starts_at,current_period_ends_at)
     VALUES($1,$2,'ACTIVE',now(),now()+interval '1 month') RETURNING id`,
    [businessId, plan.rows[0]!.id],
  );
  const invoice = await pool.query<{ id: string }>(
    `INSERT INTO subscription_invoices(
       business_id,subscription_id,invoice_number,currency_code,subtotal_minor,tax_minor,total_minor,amount_paid_minor,
       status,period_start,period_end,issued_at,due_at
     ) VALUES($1,$2,$3,'GHS',$4,0,$4,0,'OPEN',now(),now()+interval '1 month',now(),now()+interval '7 days') RETURNING id`,
    [businessId, subscription.rows[0]!.id, `INV-${Date.now()}-${Math.random().toString(16).slice(2)}`, totalMinor],
  );
  return { businessId, invoiceId: invoice.rows[0]!.id, subscriptionId: subscription.rows[0]!.id };
}

async function seedAdmin(email: string, role: string): Promise<void> {
  const passwordHash = await hashPassword(PASSWORD);
  await pool.query(
    `INSERT INTO platform_users(email,display_name,role,is_active,password_hash,password_changed_at)
     VALUES($1,$2,$3,true,$4,now())`,
    [email, `${role} Operator`, role, passwordHash],
  );
}
async function adminCookieFor(email: string, role: string): Promise<string> {
  await seedAdmin(email, role);
  const login = await app.inject({
    method: "POST",
    url: "/api/admin/session/login",
    payload: { identifier: email, password: PASSWORD, platform: "WEB", deviceKey: `${role.toLowerCase()}-billing-device` },
  });
  expect(login.statusCode, login.body).toBe(200);
  return adminCookie(login.headers);
}
function adminCookie(headers: Record<string, string | string[] | undefined>): string {
  const raw = headers["set-cookie"];
  const serialized = Array.isArray(raw) ? raw[0] : raw;
  expect(serialized).toBeTruthy();
  return serialized!.split(";", 1)[0]!;
}
function cookieHeader(cookie: string) { return { cookie }; }
function jsonHeaders(cookie: string) { return { cookie, "content-type": "application/json" }; }
async function count(table: "subscription_payments" | "subscription_payment_refunds") {
  const result = await pool.query<{ count: string }>(`SELECT count(*)::text AS count FROM ${table}`);
  return Number(result.rows[0]!.count);
}
async function invoiceState(invoiceId: string) {
  const result = await pool.query<{ amount_paid_minor: string; status: string }>(
    "SELECT amount_paid_minor::text,status FROM subscription_invoices WHERE id=$1",
    [invoiceId],
  );
  return result.rows[0]!;
}
async function tenantLedgerCounts() {
  const result = await pool.query<{ payments: string; cashbook: string }>(
    "SELECT (SELECT count(*) FROM payments)::text AS payments,(SELECT count(*) FROM cashbook_entries)::text AS cashbook",
  );
  return result.rows[0]!;
}
