import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import websocket from "@fastify/websocket";
import { AppError } from "./lib/errors";
import { resolveAuth } from "./lib/context";
import { accountRoutes } from "./modules/account";
import { authRoutes } from "./modules/auth";
import { churchRoutes } from "./modules/church";
import { setupRoutes } from "./modules/setup";
import { disciplerRoutes } from "./modules/disciplers";
import { relationshipRoutes } from "./modules/relationships";
import { lineRoutes } from "./modules/line";
import { growthRoutes } from "./modules/growth";
import { assessmentRoutes } from "./modules/assessments";
import { cycleRoutes } from "./modules/cycles";
import { planRoutes } from "./modules/plans";
import { meetingRoutes } from "./modules/meetings";
import { adminMemberRoutes } from "./modules/admin-members";
import { chatRoutes } from "./modules/chat";
import { cellRoutes } from "./modules/cells";
import { messageRoutes } from "./modules/messages";
import { spaceRoutes } from "./modules/spaces";
import { outboxRoutes } from "./modules/outbox";
import { spaceMeetingRoutes } from "./modules/space-meetings";
import { spaceQuestionRoutes } from "./modules/space-questions";
import { presenceRoutes } from "./modules/presence";
import { celebrationRoutes } from "./modules/celebrations";
import { fileRoutes } from "./modules/files";
import { callRoutes } from "./modules/calls";
import { twoFactorRoutes } from "./modules/two-factor";
import { memberInviteRoutes } from "./modules/member-invites";
import { orgLogRoutes } from "./modules/org-log";
import { staffRoutes } from "./modules/staff";
import { supportRoutes } from "./modules/support";
import { analyticsRoutes } from "./modules/analytics";
import { accessRoutes } from "./modules/access";
import { billingRoutes } from "./modules/billing";
import { networkRoutes } from "./modules/network";
import { reportRoutes } from "./modules/reports";
import { storageUseRoutes } from "./modules/storage-use";
import { calendarRoutes } from "./modules/calendar";
import { insightRoutes } from "./modules/insight";
import { journalRoutes } from "./modules/journal";
import { togetherRoutes } from "./modules/together";
import { journalFileRoutes } from "./modules/journal-files";
import { projectRoutes } from "./modules/projects";
import { boardRoutes } from "./modules/boards";
import { teamNoteRoutes } from "./modules/team-notes";
import { eventRoutes } from "./modules/events";
import { lookbackRoutes } from "./modules/lookbacks";
import { learningRoutes } from "./modules/learning";
import { academyRoutes } from "./modules/academy";
import { certificateRoutes } from "./modules/certificates";
import { wordRoutes } from "./modules/word";
import { blockRoutes } from "./modules/blocks";
import { avatarRoutes } from "./modules/avatars";
import { careRoutes } from "./modules/care";
import { pushRoutes } from "./modules/push";
import { announcementRoutes } from "./modules/announcements";
import { communityRoutes } from "./modules/community";
import { realtimeRoutes } from "./lib/realtime";
import { appDb } from "./db/pool";
import { sql } from "kysely";
import { config } from "./config";

export async function buildServer(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config.isTest ? false : { level: config.isProd ? "info" : "warn" },
    trustProxy: true,
    bodyLimit: 256 * 1024,
  });

  await app.register(cookie);
  // Small frames only: the browser sends typing and ping events, nothing else.
  await app.register(websocket, { options: { maxPayload: 4096 } });
  app.decorateRequest("auth", null);
  app.decorateRequest("halfAuth", null);
  app.addHook("onRequest", resolveAuth);

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message } });
    }
    const fe = err as { statusCode?: number; validation?: unknown; message: string };
    if (fe.statusCode && fe.statusCode < 500) {
      return reply.code(fe.statusCode).send({ error: { code: "BAD_REQUEST", message: fe.message } });
    }
    req.log.error(err);
    return reply.code(500).send({ error: { code: "INTERNAL", message: "Something went wrong. Please try again." } });
  });

  // Liveness and readiness for the load balancer.
  app.get("/health", async () => ({ ok: true }));
  app.get("/ready", async (_req, reply) => {
    try {
      await sql`select 1`.execute(appDb);
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });

  await app.register(authRoutes);
  await app.register(twoFactorRoutes);
  await app.register(memberInviteRoutes);
  await app.register(orgLogRoutes);
  await app.register(churchRoutes);
  await app.register(accountRoutes);
  await app.register(disciplerRoutes);
  await app.register(relationshipRoutes);
  await app.register(lineRoutes);
  await app.register(growthRoutes);
  await app.register(assessmentRoutes);
  await app.register(cycleRoutes);
  await app.register(planRoutes);
  await app.register(meetingRoutes);
  await app.register(adminMemberRoutes);
  await app.register(realtimeRoutes);
  await app.register(chatRoutes);
  await app.register(cellRoutes);
  await app.register(messageRoutes);
  await app.register(spaceRoutes);
  await app.register(outboxRoutes);
  await app.register(spaceMeetingRoutes);
  await app.register(spaceQuestionRoutes);
  await app.register(presenceRoutes);
  await app.register(celebrationRoutes);
  await app.register(setupRoutes);
  await app.register(fileRoutes);
  await app.register(callRoutes);
  await app.register(staffRoutes);
  await app.register(supportRoutes);
  await app.register(analyticsRoutes);
  await app.register(billingRoutes);
  await app.register(accessRoutes);
  await app.register(networkRoutes);
  await app.register(reportRoutes);
  await app.register(storageUseRoutes);
  await app.register(calendarRoutes);
  await app.register(insightRoutes);
  await app.register(journalRoutes);
  await app.register(togetherRoutes);
  await app.register(journalFileRoutes);
  await app.register(projectRoutes);
  await app.register(boardRoutes);
  await app.register(teamNoteRoutes);
  await app.register(eventRoutes);
  await app.register(lookbackRoutes);
  await app.register(learningRoutes);
  await app.register(academyRoutes);
  await app.register(certificateRoutes);
  await app.register(wordRoutes);
  await app.register(blockRoutes);
  await app.register(avatarRoutes);
  await app.register(careRoutes);
  await app.register(pushRoutes);
  await app.register(announcementRoutes);
  await app.register(communityRoutes);

  return app;
}
