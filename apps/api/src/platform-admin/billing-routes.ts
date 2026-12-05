import type { FastifyInstance } from "fastify";
import type { DatabasePool } from "../db.js";
import { authenticatePlatformAdmin, PlatformAdminError } from "./security.js";
import { getInvoice, listInvoices, listSubscriptionPayments, reconcilePayment } from "./billing-service.js";
import { getPlatformMetrics } from "./metrics-service.js";

import {getPlanChangePreview} from "./billing-proration.js";
import {listBillingAttention} from "./billing-attention.js";
import {getTrialConversionReview,activatePaidTrial} from "./billing-trial-conversion.js";
import {getPeriodEndReview,finalizePeriodEnd} from "./billing-period-end.js";
import {activateSettledRenewal} from "./billing-renewal-activate.js";
import {getRenewalReview} from "./billing-renewal-review.js";
import {getBillingDraftReview,decideBillingDraft} from "./billing-draft-review.js";
import {prepareBillingDraft} from "./billing-draft.js";
import { listBillingReadiness } from "./billing-readiness.js";

const ADMIN_COOKIE = "__Host-tradeos_admin_session";

export function registerPlatformAdminBillingRoutes(app: FastifyInstance, pool: DatabasePool): void {
  app.get("/api/admin/metrics", async (request, reply) => {
    try {
      const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { metrics: await getPlatformMetrics(pool, admin) };
    } catch (error) {
      return sendBillingError(request, reply, error, "ADMIN_METRICS_FAILED", "Platform metrics could not be loaded.");
    }
  });

  app.get<{Querystring:{after?:unknown}}>("/api/admin/billing/attention",async(request,reply)=>{
    try{
      const actor=await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      reply.header("Cache-Control","no-store");
      return await listBillingAttention(pool,actor,request.query.after);
    }catch(error){return sendBillingError(request,reply,error,"ADMIN_BILLING_ATTENTION_FAILED","Billing attention queue could not be loaded.");}
  });

  app.get<{Params:{id:string};Querystring:{targetPlanId?:unknown}}>("/api/admin/billing/subscriptions/:id/plan-change-preview",async(request,reply)=>{
    try{
      const actor=await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      reply.header("Cache-Control","no-store");
      return await getPlanChangePreview(pool,actor,request.params.id,request.query.targetPlanId);
    }catch(error){return sendBillingError(request,reply,error,"ADMIN_PRORATION_PREVIEW_FAILED","Plan change preview could not be loaded.");}
  });

  app.get("/api/admin/billing/readiness", async (request, reply) => {
    try {
      const actor = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      reply.header("Cache-Control", "no-store");
      return await listBillingReadiness(pool, actor);
    } catch (error) {
      return sendBillingError(request, reply, error, "ADMIN_BILLING_REVIEW_FAILED", "Billing readiness could not be loaded.");
    }
  });

  app.post<{Params:{id:string};Body:Parameters<typeof prepareBillingDraft>[3]}>("/api/admin/billing/subscriptions/:id/draft",async(request,reply)=>{
    try{
      const actor=await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      const result=await prepareBillingDraft(pool,actor,request.params.id,request.body??{});
      return reply.code(result.created?201:200).send(result);
    }catch(error){return sendBillingError(request,reply,error,"ADMIN_BILLING_DRAFT_FAILED","Invoice draft could not be prepared.");}
  });

  app.get<{Params:{id:string}}>("/api/admin/billing/subscriptions/:id/trial-conversion-review",async(request,reply)=>{
    try{
      const actor=await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      reply.header("Cache-Control","no-store");
      return await getTrialConversionReview(pool,actor,request.params.id);
    }catch(error){return sendBillingError(request,reply,error,"ADMIN_TRIAL_REVIEW_FAILED","Trial conversion review could not be loaded.");}
  });
  app.post<{Params:{id:string};Body:Parameters<typeof activatePaidTrial>[3]}>("/api/admin/billing/subscriptions/:id/activate-paid-trial",async(request,reply)=>{
    try{
      const actor=await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return await activatePaidTrial(pool,actor,request.params.id,request.body??{});
    }catch(error){return sendBillingError(request,reply,error,"ADMIN_TRIAL_ACTIVATION_FAILED","Paid trial conversion could not be confirmed.");}
  });

  app.get<{Params:{id:string}}>("/api/admin/billing/subscriptions/:id/period-end-review",async(request,reply)=>{
    try{
      const actor=await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      reply.header("Cache-Control","no-store");
      return await getPeriodEndReview(pool,actor,request.params.id);
    }catch(error){return sendBillingError(request,reply,error,"ADMIN_PERIOD_END_REVIEW_FAILED","Period-end review could not be loaded.");}
  });
  app.post<{Params:{id:string};Body:Parameters<typeof finalizePeriodEnd>[3]}>("/api/admin/billing/subscriptions/:id/finalize-period-end",async(request,reply)=>{
    try{
      const actor=await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return await finalizePeriodEnd(pool,actor,request.params.id,request.body??{});
    }catch(error){return sendBillingError(request,reply,error,"ADMIN_PERIOD_END_FAILED","Period-end decision could not be confirmed.");}
  });

  app.post<{Params:{id:string};Body:Parameters<typeof activateSettledRenewal>[3]}>("/api/admin/billing/subscriptions/:id/renew",async(request,reply)=>{
    try{
      const actor=await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return await activateSettledRenewal(pool,actor,request.params.id,request.body??{});
    }catch(error){return sendBillingError(request,reply,error,"ADMIN_RENEWAL_FAILED","Renewal could not be confirmed.");}
  });

  app.get<{Params:{id:string}}>("/api/admin/billing/subscriptions/:id/renewal-review",async(request,reply)=>{
    try{
      const actor=await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      reply.header("Cache-Control","no-store");
      return await getRenewalReview(pool,actor,request.params.id);
    }catch(error){return sendBillingError(request,reply,error,"ADMIN_RENEWAL_REVIEW_FAILED","Renewal review could not be loaded.");}
  });

  app.get<{Params:{id:string}}>("/api/admin/billing/invoices/:id/draft-review",async(request,reply)=>{
    try{
      const actor=await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      reply.header("Cache-Control","no-store");
      return await getBillingDraftReview(pool,actor,request.params.id);
    }catch(error){return sendBillingError(request,reply,error,"ADMIN_DRAFT_REVIEW_FAILED","Draft review could not be loaded.");}
  });
  app.post<{Params:{id:string};Body:Parameters<typeof decideBillingDraft>[3]}>("/api/admin/billing/invoices/:id/draft-decision",async(request,reply)=>{
    try{
      const actor=await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return await decideBillingDraft(pool,actor,request.params.id,request.body??{});
    }catch(error){return sendBillingError(request,reply,error,"ADMIN_DRAFT_DECISION_FAILED","Draft decision could not be completed.");}
  });

  app.get("/api/admin/billing/invoices", async (request, reply) => {
    try {
      await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { invoices: await listInvoices(pool) };
    } catch (error) {
      return sendBillingError(request, reply, error, "ADMIN_INVOICES_FAILED", "Subscription invoices could not be loaded.");
    }
  });

  app.get<{ Params: { id: string } }>("/api/admin/billing/invoices/:id", async (request, reply) => {
    try {
      await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { invoice: await getInvoice(pool, request.params.id) };
    } catch (error) {
      return sendBillingError(request, reply, error, "ADMIN_INVOICE_FAILED", "Subscription invoice could not be loaded.");
    }
  });

  app.get("/api/admin/billing/payments", async (request, reply) => {
    try {
      await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { payments: await listSubscriptionPayments(pool) };
    } catch (error) {
      return sendBillingError(request, reply, error, "ADMIN_PAYMENTS_FAILED", "Subscription payments could not be loaded.");
    }
  });

  app.post<{ Params: { id: string }; Body: { status?: unknown; reason?: unknown } }>(
    "/api/admin/billing/payments/:id/reconcile",
    async (request, reply) => {
      try {
        const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
        return { payment: await reconcilePayment(pool, admin, request.params.id, request.body ?? {}) };
      } catch (error) {
        return sendBillingError(request, reply, error, "ADMIN_PAYMENT_RECONCILE_FAILED", "Subscription payment could not be reconciled.");
      }
    },
  );
}

// Provider callback ingress is intentionally not registered here. Every provider
// requires its documented authentication and independent settlement verification.
// Hubtel v1 production does not specify signed callbacks: source-IP restrictions
// plus verified server-to-server transaction status are required before payment
// events are allowed to reach the billing service.
function readAdminCookie(header: string | undefined): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [rawName, ...rawValue] = part.trim().split("=");
    if (rawName !== ADMIN_COOKIE) continue;
    const value = rawValue.join("=");
    if (!value) return undefined;
    try { return decodeURIComponent(value); } catch { return undefined; }
  }
  return undefined;
}

function sendBillingError(
  request: { log: { error: (error: unknown) => void } },
  reply: { code: (status: number) => { send: (payload?: unknown) => unknown } },
  error: unknown,
  fallbackCode: string,
  fallbackMessage: string,
) {
  if (error instanceof PlatformAdminError) return reply.code(error.statusCode).send({ error: error.code, message: error.message });
  request.log.error(error);
  return reply.code(500).send({ error: fallbackCode, message: fallbackMessage });
}
