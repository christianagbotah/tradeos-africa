import type { FastifyInstance, FastifyReply } from "fastify";
import { listStorefrontReviews,reviewStorefront,marketplaceEnabled } from "../marketplace/storefronts.js";
import {AuthError} from "../auth/security.js";
import type { DatabasePool } from "../db.js";
import { passwordRecoveryMailSettings, sendPasswordRecoveryEmail } from "../auth/password-recovery-mail.js";
import { requestPlatformPasswordReset, confirmPlatformPasswordReset } from "./password-recovery-service.js";
import {
  authenticatePlatformAdmin,
  adminContextId,
  loginPlatformAdmin,
  logoutPlatformAdmin,
  PlatformAdminError,
} from "./security.js";
import {
  getAdminTenant,
  listAdminAuditEvents,
  listAdminDevices,
  listAdminFeatureFlags,
  listAdminReleases,
  listAdminTenants,
} from "./read-service.js";
import {
  changeAdminPassword,
  getAdminProfile,
  listOwnAdminSessions,
  revokeOwnAdminSession,
  updateAdminProfile,
} from "./profile-service.js";
import {getClientCompatibilityReview} from "./client-compatibility.js";
import {getTenantSyncDiagnostics} from "./tenant-sync-diagnostics.js";
import {exportAdminAuditMetadata} from "./audit-export.js";
import { changeTenantStatus, getTenant360 } from "./tenant-service.js";
import {
  createPlan,
  listPlans,
  listSubscriptions,
  setPlanEntitlements,
  transitionSubscription,
  updatePlan,
} from "./subscription-service.js";
import {
  createPlatformAdmin,
  listPlatformAdmins,
  setPlatformAdminActive,
  updatePlatformAdminRole,
} from "./admin-user-service.js";
import {
  listHubtelMerchantAccountReviews,reviewHubtelMerchantAccount,
} from "./hubtel-merchant-reviews.js";

const ADMIN_COOKIE = "__Host-tradeos_admin_session";

export function registerPlatformAdminRoutes(app: FastifyInstance, pool: DatabasePool): void {
  app.get("/api/admin/marketplace/storefronts",async(request,reply)=>{
    reply.header("Cache-Control","no-store");
    if(!marketplaceEnabled())return reply.code(404).send({error:"MARKETPLACE_NOT_FOUND"});
    try{return await listStorefrontReviews(pool,await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]));}
    catch(error){if(error instanceof AuthError)return reply.code(error.statusCode).send({error:error.code,message:error.message});return sendAdminError(request,reply,error,"ADMIN_MARKETPLACE_FAILED","Storefront reviews unavailable");}
  });
  app.post<{Params:{storefrontId:string}}>("/api/admin/marketplace/storefronts/:storefrontId/review",{bodyLimit:4096},async(request,reply)=>{
    reply.header("Cache-Control","no-store");
    if(!marketplaceEnabled())return reply.code(404).send({error:"MARKETPLACE_NOT_FOUND"});
    try{return await reviewStorefront(pool,await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]),request.params.storefrontId,request.body);}
    catch(error){if(error instanceof AuthError)return reply.code(error.statusCode).send({error:error.code,message:error.message});return sendAdminError(request,reply,error,"ADMIN_MARKETPLACE_FAILED","Storefront review unavailable");}
  });
  app.post<{ Body: { email?: unknown } }>("/api/admin/password/forgot", async (request, reply) => {
    // The administrator link origin is configured separately from merchant UI.
    const settings = passwordRecoveryMailSettings({
      ...process.env,
      TRADEOS_PASSWORD_RESET_PUBLIC_ORIGIN: process.env.TRADEOS_ADMIN_RESET_PUBLIC_ORIGIN,
    });
    if (!settings) return reply.code(503).send({
      error: "ADMIN_RECOVERY_UNAVAILABLE",
      message: "Administrator email recovery is temporarily unavailable. Contact platform support.",
    });
    try {
      const result = await requestPlatformPasswordReset(pool, request.body?.email, {
        publicOrigin: settings.publicOrigin,
        deliver: (mail) => sendPasswordRecoveryEmail(mail, settings),
        reportDeliveryFailure: () => request.log.error("Administrator recovery mail submission failed"),
      });
      reply.header("Cache-Control", "no-store");
      return reply.code(202).send(result);
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_RECOVERY_FAILED", "Recovery could not be requested.");
    }
  });

  app.post<{ Body: { token?: unknown; newPassword?: unknown } }>(
    "/api/admin/password/reset", async (request, reply) => {
      try {
        await confirmPlatformPasswordReset(pool, request.body?.token, request.body?.newPassword);
        reply.header("Cache-Control","no-store");
        return { message: "Administrator password reset. Sign in with your new password." };
      } catch (error) {
        return sendAdminError(request, reply, error, "ADMIN_RECOVERY_RESET_FAILED", "Password could not be reset.");
      }
    },
  );


  app.post<{ Body: { identifier?: unknown; password?: unknown; platform?: unknown; deviceKey?: unknown } }>(
    "/api/admin/session/login",
    async (request, reply) => {
      try {
        const result = await loginPlatformAdmin(pool, request.body ?? {});
        setAdminCookie(reply, result.sessionToken, result.session.expiresAt);
        return { adminUser: result.adminUser, session: {...result.session,contextId:result.contextId} };
      } catch (error) {
        return sendAdminError(request, reply, error, "ADMIN_LOGIN_FAILED", "Administrator sign-in failed.");
      }
    },
  );

  app.get("/api/admin/session/me", async (request, reply) => {
    try {
      const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return {
        adminUser: stripContext(admin),
        session: { expiresAt: admin.expiresAt, idleExpiresAt: admin.idleExpiresAt,contextId:adminContextId(admin.sessionId,admin.role) },
      };
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_ME_FAILED", "Administrator session could not be verified.");
    }
  });

  app.post("/api/admin/session/logout", async (request, reply) => {
    try {
      const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      await logoutPlatformAdmin(pool, admin.sessionId, admin.id);
      clearAdminCookie(reply);
      return reply.code(204).send();
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_LOGOUT_FAILED", "Administrator session could not be signed out.");
    }
  });

  app.get("/api/admin/profile", async (request, reply) => {
    try {
      const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { profile: await getAdminProfile(pool, admin) };
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_PROFILE_FAILED", "Administrator profile could not be loaded.");
    }
  });

  app.patch<{ Body: { email?: unknown; displayName?: unknown } }>("/api/admin/profile", async (request, reply) => {
    try {
      const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { profile: await updateAdminProfile(pool, admin, request.body ?? {}) };
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_PROFILE_UPDATE_FAILED", "Administrator profile could not be updated.");
    }
  });

  app.post<{ Body: { currentPassword?: unknown; newPassword?: unknown } }>("/api/admin/profile/password", async (request, reply) => {
    try {
      const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      await changeAdminPassword(pool, admin, request.body ?? {});
      return reply.code(204).send();
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_PASSWORD_CHANGE_FAILED", "Administrator password could not be changed.");
    }
  });

  app.get("/api/admin/profile/sessions", async (request, reply) => {
    try {
      const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { sessions: await listOwnAdminSessions(pool, admin) };
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_SESSIONS_FAILED", "Administrator sessions could not be loaded.");
    }
  });

  app.delete<{ Params: { sessionId: string } }>("/api/admin/profile/sessions/:sessionId", async (request, reply) => {
    try {
      const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      await revokeOwnAdminSession(pool, admin, request.params.sessionId);
      return reply.code(204).send();
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_SESSION_REVOKE_FAILED", "Administrator session could not be revoked.");
    }
  });

  app.get("/api/admin/admins", async (request, reply) => {
    try {
      const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { admins: await listPlatformAdmins(pool, admin) };
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_USERS_FAILED", "Platform administrators could not be loaded.");
    }
  });

  app.post<{ Body: { email?: unknown; displayName?: unknown; role?: unknown; reason?: unknown } }>(
    "/api/admin/admins",
    async (request, reply) => {
      try {
        const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
        return reply.code(201).send({ admin: await createPlatformAdmin(pool, admin, request.body ?? {}) });
      } catch (error) {
        return sendAdminError(request, reply, error, "ADMIN_USER_CREATE_FAILED", "Platform administrator could not be created.");
      }
    },
  );

  app.patch<{ Params: { id: string }; Body: { role?: unknown; reason?: unknown } }>(
    "/api/admin/admins/:id/role",
    async (request, reply) => {
      try {
        const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
        return { admin: await updatePlatformAdminRole(pool, admin, request.params.id, request.body ?? {}) };
      } catch (error) {
        return sendAdminError(request, reply, error, "ADMIN_USER_ROLE_FAILED", "Administrator role could not be changed.");
      }
    },
  );

  app.patch<{ Params: { id: string }; Body: { active?: unknown; reason?: unknown } }>(
    "/api/admin/admins/:id/status",
    async (request, reply) => {
      try {
        const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
        return { admin: await setPlatformAdminActive(pool, admin, request.params.id, request.body ?? {}) };
      } catch (error) {
        return sendAdminError(request, reply, error, "ADMIN_USER_STATUS_FAILED", "Administrator status could not be changed.");
      }
    },
  );

  app.get("/api/admin/tenants", async (request, reply) => {
    try {
      await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { tenants: await listAdminTenants(pool) };
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_TENANTS_FAILED", "Tenants could not be loaded.");
    }
  });

  app.get<{Params:{id:string}}>("/api/admin/tenants/:id/sync-diagnostics",async(request,reply)=>{
    reply.header("Cache-Control","no-store");
    try{
      const actor=await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return await getTenantSyncDiagnostics(pool,actor,request.params.id);
    }catch(error){
      if(error instanceof PlatformAdminError)return reply.code(error.statusCode).send({error:error.code,message:error.message});
      request.log.error({event:"ADMIN_SYNC_DIAGNOSTICS_FAILED"});
      return reply.code(503).send({error:"ADMIN_SYNC_DIAGNOSTICS_UNAVAILABLE",message:"Tenant sync diagnostics unavailable."});
    }
  });

  app.get<{ Params: { id: string } }>("/api/admin/tenants/:id/overview", async (request, reply) => {
    try {
      const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { tenant: await getTenant360(pool, admin, request.params.id) };
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_TENANT_OVERVIEW_FAILED", "Tenant overview could not be loaded.");
    }
  });

  app.patch<{ Params: { id: string }; Body: { status?: unknown; reason?: unknown; expectedUpdatedAt?: unknown } }>(
    "/api/admin/tenants/:id/status",
    async (request, reply) => {
      try {
        const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
        return { tenant: await changeTenantStatus(pool, admin, request.params.id, request.body ?? {}) };
      } catch (error) {
        return sendAdminError(request, reply, error, "ADMIN_TENANT_STATUS_FAILED", "Tenant status could not be changed.");
      }
    },
  );

  app.get<{ Params: { id: string } }>("/api/admin/tenants/:id", async (request, reply) => {
    try {
      await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { tenant: await getAdminTenant(pool, request.params.id) };
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_TENANT_FAILED", "Tenant details could not be loaded.");
    }
  });

  app.get<{ Querystring: { limit?: string } }>(
    "/api/admin/payments/hubtel/merchant-accounts",
    async (request, reply) => {
      try {
        const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
        reply.header("Cache-Control","no-store");
        return await listHubtelMerchantAccountReviews(pool,admin,{
          limit:Number(request.query?.limit??50),
        });
      } catch (error) {
        return sendAdminError(request,reply,error,
          "ADMIN_HUBTEL_MERCHANT_REVIEWS_FAILED",
          "Hubtel merchant account reviews could not be loaded.");
      }
    },
  );

  app.post<{ Params: { businessId: string }; Body: {
    decision?:unknown;evidenceReference?:unknown;rationale?:unknown;
    beneficiaryOwnershipConfirmed?:unknown;expectedCredentialRevision?:unknown;
    expectedReviewVersion?:unknown;
  } }>(
    "/api/admin/payments/hubtel/merchant-accounts/:businessId/review",
    {bodyLimit:4096},
    async (request, reply) => {
      try {
        const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
        reply.header("Cache-Control","no-store");
        return {review:await reviewHubtelMerchantAccount(
          pool,admin,request.params.businessId,{
            decision:request.body?.decision,
            evidenceReference:request.body?.evidenceReference,
            rationale:request.body?.rationale,
            beneficiaryOwnershipConfirmed:request.body?.beneficiaryOwnershipConfirmed,
            expectedCredentialRevision:request.body?.expectedCredentialRevision,
            expectedReviewVersion:request.body?.expectedReviewVersion,
          })};
      } catch (error) {
        return sendAdminError(request,reply,error,
          "ADMIN_HUBTEL_MERCHANT_REVIEW_FAILED",
          "Hubtel merchant account review could not be recorded.");
      }
    },
  );

  app.get("/api/admin/plans", async (request, reply) => {
    try {
      await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { plans: await listPlans(pool) };
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_PLANS_FAILED", "Plans could not be loaded.");
    }
  });

  app.post<{ Body: Record<string, unknown> }>("/api/admin/plans", async (request, reply) => {
    try {
      const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return reply.code(201).send({ plan: await createPlan(pool, admin, request.body ?? {}) });
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_PLAN_CREATE_FAILED", "Plan could not be created.");
    }
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>("/api/admin/plans/:id", async (request, reply) => {
    try {
      const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { plan: await updatePlan(pool, admin, request.params.id, request.body ?? {}) };
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_PLAN_UPDATE_FAILED", "Plan could not be updated.");
    }
  });

  app.put<{ Params: { id: string }; Body: { entitlements?: unknown; reason?: unknown; expectedUpdatedAt?: unknown } }>(
    "/api/admin/plans/:id/entitlements",
    async (request, reply) => {
      try {
        const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
        return { plan: await setPlanEntitlements(pool, admin, request.params.id, request.body ?? {}) };
      } catch (error) {
        return sendAdminError(request, reply, error, "ADMIN_PLAN_ENTITLEMENTS_FAILED", "Plan entitlements could not be updated.");
      }
    },
  );

  app.get("/api/admin/subscriptions", async (request, reply) => {
    try {
      await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { subscriptions: await listSubscriptions(pool) };
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_SUBSCRIPTIONS_FAILED", "Subscriptions could not be loaded.");
    }
  });

  app.post<{ Params: { id: string }; Body: { planId?: unknown; mode?: unknown; reason?: unknown } }>(
    "/api/admin/tenants/:id/subscription",
    async (request, reply) => {
      try {
        const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
        const subscription = await transitionSubscription(pool, admin, {
          action: "ASSIGN", businessId: request.params.id, planId: request.body?.planId, mode: request.body?.mode, reason: request.body?.reason,
        });
        return reply.code(201).send({ subscription });
      } catch (error) {
        return sendAdminError(request, reply, error, "ADMIN_SUBSCRIPTION_CREATE_FAILED", "Subscription could not be assigned.");
      }
    },
  );

  app.patch<{ Params: { id: string }; Body: { action?: unknown; planId?: unknown; reason?: unknown; expectedUpdatedAt?: unknown } }>(
    "/api/admin/subscriptions/:id",
    async (request, reply) => {
      try {
        const admin = await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
        return { subscription: await transitionSubscription(pool, admin, {
          subscriptionId: request.params.id, action: request.body?.action, planId: request.body?.planId,
          reason: request.body?.reason, expectedUpdatedAt: request.body?.expectedUpdatedAt,
        }) };
      } catch (error) {
        return sendAdminError(request, reply, error, "ADMIN_SUBSCRIPTION_UPDATE_FAILED", "Subscription could not be changed.");
      }
    },
  );

  app.get("/api/admin/devices", async (request, reply) => {
    try {
      await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { devices: await listAdminDevices(pool) };
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_DEVICES_FAILED", "Device health could not be loaded.");
    }
  });

  app.get<{Querystring:{from?:string;to?:string}}>("/api/admin/audit-events/export",async(request,reply)=>{
    try{
      const actor=await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      const csv=await exportAdminAuditMetadata(pool,actor,request.query);
      return reply.header("Cache-Control","private, no-store").header("Content-Disposition",'attachment; filename="tradeos-platform-audit.csv"').header("X-Content-Type-Options","nosniff").type("text/csv; charset=utf-8").send(csv);
    }catch(error){return sendAdminError(request,reply,error,"ADMIN_AUDIT_EXPORT_FAILED","Audit metadata export unavailable.");}
  });
  app.get<{ Querystring: { limit?: string } }>("/api/admin/audit-events", async (request, reply) => {
    try {
      await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { events: await listAdminAuditEvents(pool, request.query?.limit) };
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_AUDIT_FAILED", "Platform audit events could not be loaded.");
    }
  });

  app.get("/api/admin/releases/compatibility",async(request,reply)=>{
    try{
      await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      reply.header("Cache-Control","no-store");
      return await getClientCompatibilityReview(pool);
    }catch(error){return sendAdminError(request,reply,error,"ADMIN_COMPATIBILITY_REVIEW_FAILED","Client compatibility review unavailable.");}
  });

  app.get("/api/admin/releases", async (request, reply) => {
    try {
      await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      return { releases: await listAdminReleases(pool) };
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_RELEASES_FAILED", "Client releases could not be loaded.");
    }
  });

  app.get("/api/admin/feature-flags", async (request, reply) => {
    try {
      await authenticatePlatformAdmin(pool, readAdminCookie(request.headers.cookie), request.headers["x-tradeos-admin-context"]);
      reply.header("Cache-Control","no-store");
      return await listAdminFeatureFlags(pool);
    } catch (error) {
      return sendAdminError(request, reply, error, "ADMIN_FLAGS_FAILED", "Feature flags could not be loaded.");
    }
  });
}

function setAdminCookie(reply: FastifyReply, token: string, expiresAt: string): void {
  const expires = new Date(expiresAt).toUTCString();
  reply.header(
    "Set-Cookie",
    `${ADMIN_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Expires=${expires}`,
  );
}

function clearAdminCookie(reply: FastifyReply): void {
  reply.header(
    "Set-Cookie",
    `${ADMIN_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`,
  );
}

function readAdminCookie(header: string | undefined): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [rawName, ...rawValue] = part.trim().split("=");
    if (rawName !== ADMIN_COOKIE) continue;
    const value = rawValue.join("=");
    if (!value) return undefined;
    try {
      return decodeURIComponent(value);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function stripContext(admin: Awaited<ReturnType<typeof authenticatePlatformAdmin>>) {
  return {
    id: admin.id,
    email: admin.email,
    displayName: admin.displayName,
    role: admin.role,
    lastLoginAt: admin.lastLoginAt,
  };
}

function sendAdminError(
  request: { log: { error: (error: unknown) => void } },
  reply: { code: (status: number) => { send: (payload?: unknown) => unknown } },
  error: unknown,
  fallbackCode: string,
  fallbackMessage: string,
) {
  if (error instanceof PlatformAdminError) {
    return reply.code(error.statusCode).send({ error: error.code, message: error.message });
  }
  request.log.error(error);
  return reply.code(500).send({ error: fallbackCode, message: fallbackMessage });
}
