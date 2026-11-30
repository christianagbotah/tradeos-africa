import type { FastifyInstance } from "fastify";
import type { BusinessBriefingRange, BusinessActionTransition, MerchantAutomationConfigUpdate, BusinessQuestionRequest } from "@tradeos/contracts";
import type { DatabasePool } from "../db.js";
import {requireAiInsights} from "../auth/entitlements.js";
import { requireBusinessRole, type BusinessRole } from "../auth/authorization.js";
import { authenticateAccessToken, AuthError } from "../auth/security.js";
import { ReportError } from "../reports.js";
import {loadAccountObligationOverview} from "./account-obligation-service.js";
import { buildBusinessBriefing } from "./briefing-service.js";
import { listBusinessAttention, evaluateBusinessAttention } from "./attention-service.js";
import { listBusinessActions, generateBusinessActions, transitionBusinessAction, listBusinessActionHistory, explainBusinessAction, BusinessActionError } from "./action-service.js";
import { readMerchantAutomation, configureMerchantAutomation, proposeMerchantAutomation, decideMerchantAutomationRun, MerchantAutomationError } from "./merchant-automation-service.js";
import { loadInventoryIntelligence, InventoryIntelligenceError, type InventoryPlanningHorizon } from "./inventory-intelligence-service.js";
import { answerBusinessQuestion, BusinessQuestionError } from "./question-service.js";
import { unsupportedBranchRanking } from "./question-periods.js";
import { resolveBusinessFollowUp } from "./question-followups.js";
import { classifyBusinessQuestion } from "./question-service.js";
import { listBusinessNotifications, acknowledgeBusinessNotification, BusinessNotificationError } from "./notification-service.js";
import { listBusinessEventFeed, readInternalFeedDeliveryStatus,listInternalFeedReview,requeueInternalFeedReview } from "../commerce/internal-event-feed.js";
import type { BusinessNotificationKind } from "@tradeos/contracts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BRIEFING_ROLES: readonly BusinessRole[] = ["OWNER", "ADMIN", "MANAGER", "ACCOUNTANT"];
type Query = { businessId?: string; branchId?: string; range?: string };

export function registerBusinessIntelligenceRoutes(app: FastifyInstance, pool: DatabasePool): void {
  app.get<{Querystring:Query;Params:{kind:string;accountId:string}}>("/v1/intelligence/accounts/:kind/:accountId",async(request,reply)=>{
    try{
      const {businessId,branchId}=await readAuthorizedScope(pool,request.headers.authorization,request.query);
      if(!branchId)throw new ReportError("branchId is required.");
      const {kind}=request.params;
      if(kind!=="customer"&&kind!=="supplier")throw new ReportError("Unknown account kind.");
      const accountId=validUuid(request.params.accountId,"accountId");
      return reply.header("Cache-Control","private, no-store, max-age=0").send(await loadAccountObligationOverview(pool,businessId,branchId,kind,accountId));
    }catch(error){return sendBusinessIntelligenceError(request,reply,error,"ACCOUNT_OBLIGATION_READ_FAILED");}
  });


  // Real, durable subscriber for canonical outbox events. Owners and
  // financial managers only; every request is scoped to an active branch.
  // This endpoint never exposes raw event/provider payloads.
  app.get<{ Querystring: Query }>(
    "/v1/intelligence/activity-feed", async (request, reply) => {
      try {
        const scope = await notificationScope(
          pool, request.headers.authorization, request.query,
        );
        const result = await listBusinessEventFeed(
          pool, scope.businessId, scope.branchId,
        );
        return reply.header("Cache-Control", "private, no-store, max-age=0").send(result);
      } catch (error) {
        return sendBusinessIntelligenceError(
          request, reply, error, "BUSINESS_ACTIVITY_FEED_READ_FAILED",
        );
      }
    },
  );


  app.get<{ Querystring: Query }>("/v1/intelligence/activity-feed/status", async(request,reply)=>{
    try{
      const scope=await notificationScope(pool,request.headers.authorization,request.query);
      const result=await readInternalFeedDeliveryStatus(pool,scope.businessId,scope.branchId);
      return reply.header("Cache-Control","private, no-store, max-age=0").send(result);
    }catch(error){
      return sendBusinessIntelligenceError(request,reply,error,"BUSINESS_ACTIVITY_STATUS_READ_FAILED");
    }
  });

  app.get<{Querystring:Query}>("/v1/intelligence/activity-feed/review",async(request,reply)=>{
    try{
      const scope=await ownerAutomationScope(pool,request.headers.authorization,request.query);
      return reply.header("Cache-Control","private, no-store, max-age=0").send(await listInternalFeedReview(pool,scope));
    }catch(error){return sendBusinessIntelligenceError(request,reply,error,"EVENT_REVIEW_READ_FAILED");}
  });
  app.post<{Querystring:Query;Params:{eventId:string};Body:{reason?:unknown}}>("/v1/intelligence/activity-feed/review/:eventId/requeue",async(request,reply)=>{
    try{
      const scope=await ownerAutomationScope(pool,request.headers.authorization,request.query);
      const eventId=validUuid(request.params.eventId,"eventId");
      return reply.header("Cache-Control","private, no-store, max-age=0").send(await requeueInternalFeedReview(pool,{...scope,eventId,reason:request.body?.reason}));
    }catch(error){return sendBusinessIntelligenceError(request,reply,error,"EVENT_REQUEUE_FAILED");}
  });

  app.get<{ Querystring: Query }>("/v1/intelligence/notifications", async (request, reply) => {
    try {
      const scope = await notificationScope(pool, request.headers.authorization, request.query);
      return await listBusinessNotifications(pool, scope);
    } catch (error) {
      return sendBusinessIntelligenceError(request, reply, error, "BUSINESS_NOTIFICATIONS_READ_FAILED");
    }
  });

  app.post<{ Params: { kind: string; notificationId: string }; Querystring: Query }>(
    "/v1/intelligence/notifications/:kind/:notificationId/read", async (request, reply) => {
      try {
        const scope = await notificationScope(pool, request.headers.authorization, request.query);
        const notificationId = validUuid(request.params.notificationId, "notificationId");
        const kind = request.params.kind;
        if (kind !== "ATTENTION" && kind !== "APPROVAL") {
          throw new BusinessNotificationError("Unknown notification kind.");
        }
        return await acknowledgeBusinessNotification(pool, {
          ...scope, sourceId: notificationId, kind: kind as BusinessNotificationKind,
        });
      } catch (error) {
        return sendBusinessIntelligenceError(request, reply, error, "BUSINESS_NOTIFICATION_ACK_FAILED");
      }
    },
  );



  app.post<{ Body: BusinessQuestionRequest }>("/v1/intelligence/question", async (request, reply) => {
    try {
      const { businessId, branchId } = await readAuthorizedScope(
        pool, request.headers.authorization, request.body ?? {},
      );
      await requireAiInsights(pool,businessId);
      const question = request.body?.question;
      const previousQuestion = request.body?.previousQuestion;
      if (typeof question !== "string" || question.trim().length < 4 || question.length > 400) {
        throw new BusinessQuestionError("Question must contain 4 to 400 characters.");
      }
      if (previousQuestion !== undefined &&
          (typeof previousQuestion !== "string" || previousQuestion.length > 400)) {
        throw new BusinessQuestionError("Previous question must be 400 characters or fewer.");
      }
      // Resolve an allow-listed follow-up using only the previous topic, not its
      // answer or tenant ID. Authorization is applied to the EFFECTIVE question.
      const resolved = resolveBusinessFollowUp(
        question, previousQuestion,
        previousQuestion ? classifyBusinessQuestion(previousQuestion) : "UNSUPPORTED",
      );
      let allowCrossBranchRanking = false;
      if (unsupportedBranchRanking(resolved.effectiveQuestion)) {
        // A follow-up must not bypass the OWNER/ADMIN-only branch ranking gate.
        const auth = await authenticateAccessToken(pool, request.headers.authorization);
        await requireBusinessRole(pool, auth, businessId, ["OWNER", "ADMIN"]);
        allowCrossBranchRanking = true;
      }
      const answer = await answerBusinessQuestion(
        pool, businessId, branchId, resolved.effectiveQuestion, allowCrossBranchRanking,
      );
      return reply.header("Cache-Control", "private, no-store, max-age=0").send({
        ...answer,
        question: question.trim(),
        ...(resolved.usedContext ? { interpretedQuestion: resolved.effectiveQuestion } : {}),
      });
    } catch (error) {
      return sendBusinessIntelligenceError(request, reply, error, "BUSINESS_QUESTION_FAILED");
    }
  });



  app.get<{ Querystring: Query & { horizonDays?: string;itemId?:string } }>(
    "/v1/intelligence/inventory", async (request, reply) => {
      try {
        const auth = await authenticateAccessToken(pool, request.headers.authorization);
        const businessId = validUuid(request.query.businessId, "businessId");
        const branchId = validUuid(request.query.branchId, "branchId");
        await requireBusinessRole(pool, auth, businessId,
          ["OWNER","ADMIN","MANAGER","INVENTORY","ACCOUNTANT"]);
        await requireAiInsights(pool,businessId);
        const selected = request.query.horizonDays ?? "14";
        if (selected !== "7" && selected !== "14" && selected !== "30") {
          throw new InventoryIntelligenceError("horizonDays must be 7, 14 or 30");
        }
        const itemId=request.query.itemId===undefined?null:validUuid(request.query.itemId,"itemId");
        return reply.header("Cache-Control","private, no-store, max-age=0").send(await loadInventoryIntelligence(pool, businessId, branchId,
          Number(selected) as InventoryPlanningHorizon,new Date(),itemId));
      } catch (error) {
        return sendBusinessIntelligenceError(request, reply, error, "INVENTORY_ADVISORY_FAILED");
      }
    },
  );


  app.get<{ Querystring: Query }>("/v1/intelligence/automation", async (request, reply) => {
    try {
      const { businessId, branchId } = await readAuthorizedScope(pool, request.headers.authorization, request.query);
      if (branchId === null) throw new ReportError("branchId is required.");
      return await readMerchantAutomation(pool, businessId, branchId);
    } catch (error) {
      return sendBusinessIntelligenceError(request, reply, error, "MERCHANT_AUTOMATION_READ_FAILED");
    }
  });

  app.put<{ Querystring: Query; Body: MerchantAutomationConfigUpdate }>(
    "/v1/intelligence/automation/config", async (request, reply) => {
      try {
        const { businessId, branchId, userId } = await ownerAutomationScope(pool, request.headers.authorization, request.query);
        return await configureMerchantAutomation(pool, businessId, branchId, userId, request.body);
      } catch (error) {
        return sendBusinessIntelligenceError(request, reply, error, "MERCHANT_AUTOMATION_CONFIG_FAILED");
      }
    },
  );

  app.post<{ Querystring: Query }>("/v1/intelligence/automation/propose", async (request, reply) => {
    try {
      const { businessId, branchId } = await ownerAutomationScope(pool, request.headers.authorization, request.query);
      const proposedCount = await proposeMerchantAutomation(pool, businessId, branchId);
      return { proposedCount, ...(await readMerchantAutomation(pool, businessId, branchId)) };
    } catch (error) {
      return sendBusinessIntelligenceError(request, reply, error, "MERCHANT_AUTOMATION_PROPOSAL_FAILED");
    }
  });

  app.post<{ Querystring: Query; Params: { runId: string }; Body: { decision?: "APPROVE" | "REJECT" } }>(
    "/v1/intelligence/automation/runs/:runId/decision", async (request, reply) => {
      try {
        const { businessId, branchId, userId } = await ownerAutomationScope(pool, request.headers.authorization, request.query);
        const runId = validUuid(request.params.runId, "runId");
        return await decideMerchantAutomationRun(pool, {
          businessId, branchId, runId, actorUserId: userId,
          decision: request.body?.decision as "APPROVE" | "REJECT",
        });
      } catch (error) {
        return sendBusinessIntelligenceError(request, reply, error, "MERCHANT_AUTOMATION_DECISION_FAILED");
      }
    },
  );

  app.get<{ Querystring: Query }>("/v1/intelligence/actions", async (request, reply) => {
    try {
      const { businessId, branchId } = await readAuthorizedScope(pool, request.headers.authorization, request.query);
      return await listBusinessActions(pool, businessId, branchId);
    } catch (error) {
      return sendBusinessIntelligenceError(request, reply, error, "BUSINESS_ACTION_READ_FAILED");
    }
  });

  app.post<{ Querystring: Query }>("/v1/intelligence/actions/generate", async (request, reply) => {
    try {
      const auth = await authenticateAccessToken(pool, request.headers.authorization);
      const { businessId, branchId } = await readAuthorizedScope(pool, request.headers.authorization, request.query);
      await requireAiInsights(pool,businessId);
      return await generateBusinessActions(pool, businessId, branchId, auth.userId);
    } catch (error) {
      return sendBusinessIntelligenceError(request, reply, error, "BUSINESS_ACTION_GENERATION_FAILED");
    }
  });

  app.get<{ Params: { actionId: string }; Querystring: Query }>(
    "/v1/intelligence/actions/:actionId/explanation", async (request, reply) => {
      try {
        const { businessId, branchId } = await readAuthorizedScope(pool, request.headers.authorization, request.query);
        const actionId = validUuid(request.params.actionId, "actionId");
        const explanation = await explainBusinessAction(pool,businessId,branchId,actionId);
        return reply.header("Cache-Control","private, no-store, max-age=0").send(explanation);
      } catch (error) {
        return sendBusinessIntelligenceError(request,reply,error,"BUSINESS_ACTION_EXPLANATION_FAILED");
      }
    },
  );

  app.get<{ Params: { actionId: string }; Querystring: Query }>(
    "/v1/intelligence/actions/:actionId/history", async (request, reply) => {
      try {
        const { businessId, branchId } = await readAuthorizedScope(pool, request.headers.authorization, request.query);
        const actionId = validUuid(request.params.actionId, "actionId");
        return await listBusinessActionHistory(pool, businessId, branchId, actionId);
      } catch (error) {
        return sendBusinessIntelligenceError(request, reply, error, "BUSINESS_ACTION_HISTORY_FAILED");
      }
    },
  );

  app.patch<{ Params: { actionId: string }; Querystring: Query; Body: BusinessActionTransition }>(
    "/v1/intelligence/actions/:actionId", async (request, reply) => {
      try {
        const auth = await authenticateAccessToken(pool, request.headers.authorization);
        const { businessId, branchId } = await readAuthorizedScope(pool, request.headers.authorization, request.query);
        const actionId = validUuid(request.params.actionId, "actionId");
        return await transitionBusinessAction(pool, {
          businessId, branchId, actionId, actorUserId: auth.userId, transition: request.body,
        });
      } catch (error) {
        return sendBusinessIntelligenceError(request, reply, error, "BUSINESS_ACTION_UPDATE_FAILED");
      }
    },
  );

  app.get<{ Querystring: Query }>("/v1/intelligence/attention", async (request, reply) => {
    try {
      const { businessId, branchId } = await readAuthorizedScope(pool, request.headers.authorization, request.query);
      return await listBusinessAttention(pool, businessId, branchId);
    } catch (error) {
      return sendBusinessIntelligenceError(request, reply, error, "BUSINESS_ATTENTION_READ_FAILED");
    }
  });

  app.post<{ Querystring: Query }>("/v1/intelligence/attention/evaluate", async (request, reply) => {
    try {
      const { businessId, branchId } = await readAuthorizedScope(pool, request.headers.authorization, request.query);
      return await evaluateBusinessAttention(pool, businessId, branchId);
    } catch (error) {
      return sendBusinessIntelligenceError(request, reply, error, "BUSINESS_ATTENTION_EVALUATION_FAILED");
    }
  });

  app.get<{ Querystring: Query }>("/v1/intelligence/briefing", async (request, reply) => {
    try {
      const auth = await authenticateAccessToken(pool, request.headers.authorization);
      const businessId = validUuid(request.query.businessId, "businessId");
      const branchId = request.query.branchId === undefined
        ? null : validUuid(request.query.branchId, "branchId");
      const range = validRange(request.query.range);
      // Authorization must be checked before loading any branch-scoped facts.
      // A supplied businessId/branchId can never override the actor's membership.
      await requireBusinessRole(pool, auth, businessId, BRIEFING_ROLES);
      await requireAiInsights(pool,businessId);
      return await buildBusinessBriefing(pool, businessId, branchId, range);
    } catch (error) {
      if (error instanceof AuthError || error instanceof ReportError) {
        return reply.code(error.statusCode).send({ error: error.code, message: error.message });
      }
      request.log.error(error);
      return reply.code(500).send({
        error: "BUSINESS_BRIEFING_FAILED",
        message: "Business briefing could not be loaded. Sales and other operations are unaffected.",
      });
    }
  });
}

function validUuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw new ReportError(`${field} must be a UUID`);
  }
  return value;
}

function validRange(value: unknown): BusinessBriefingRange {
  if (value === undefined) return "today";
  if (value !== "today" && value !== "week" && value !== "month") {
    throw new ReportError("range must be today, week or month");
  }
  return value;
}

async function readAuthorizedScope(
  pool: DatabasePool, authorization: string | undefined, query: Query,
): Promise<{ businessId: string; branchId: string | null }> {
  const auth = await authenticateAccessToken(pool, authorization);
  const businessId = validUuid(query.businessId, "businessId");
  const branchId = query.branchId === undefined ? null : validUuid(query.branchId, "branchId");
  await requireBusinessRole(pool, auth, businessId, BRIEFING_ROLES);
  if (branchId !== null) {
    const branch = await pool.query(
      "SELECT 1 FROM branches WHERE id=$1 AND business_id=$2 AND is_active=true",
      [branchId, businessId],
    );
    if (!branch.rows[0]) throw new ReportError("Branch not found", "BRANCH_NOT_FOUND", 404);
  }
  return { businessId, branchId };
}

async function ownerAutomationScope(
  pool: DatabasePool, authorization: string | undefined, query: Query,
): Promise<{ businessId: string; branchId: string; userId: string }> {
  const auth = await authenticateAccessToken(pool, authorization);
  const businessId = validUuid(query.businessId, "businessId");
  const branchId = validUuid(query.branchId, "branchId");
  await requireBusinessRole(pool, auth, businessId, ["OWNER"]);
  const branch = await pool.query(
    "SELECT 1 FROM branches WHERE id=$1 AND business_id=$2 AND is_active=true",
    [branchId, businessId],
  );
  if (!branch.rows[0]) throw new ReportError("Branch not found", "BRANCH_NOT_FOUND", 404);
  return { businessId, branchId, userId: auth.userId };
}

async function notificationScope(
  pool: DatabasePool, authorization: string | undefined, query: Query,
): Promise<{ businessId: string; branchId: string; userId: string; isOwner: boolean }> {
  const auth = await authenticateAccessToken(pool, authorization);
  const businessId = validUuid(query.businessId, "businessId");
  const branchId = validUuid(query.branchId, "branchId");
  const access = await requireBusinessRole(pool, auth, businessId, BRIEFING_ROLES);
  const branch = await pool.query(
    "SELECT 1 FROM branches WHERE id=$1 AND business_id=$2 AND is_active=true",
    [branchId, businessId],
  );
  if (!branch.rows[0]) throw new ReportError("Branch not found", "BRANCH_NOT_FOUND", 404);
  return { businessId, branchId, userId: auth.userId, isOwner: access.role === "OWNER" };
}

function sendBusinessIntelligenceError(
  request: { log: { error: (value: unknown) => void } },
  reply: { code: (status: number) => { send: (payload: unknown) => unknown } },
  error: unknown, fallbackCode: string,
) {
  if (error instanceof AuthError || error instanceof ReportError || error instanceof BusinessActionError || error instanceof MerchantAutomationError || error instanceof InventoryIntelligenceError || error instanceof BusinessQuestionError || error instanceof BusinessNotificationError) {
    return reply.code(error.statusCode).send({ error: error.code, message: error.message });
  }
  request.log.error(error);
  return reply.code(500).send({ error: fallbackCode, message: "Business intelligence is temporarily unavailable. Sales and other operations are unaffected." });
}
