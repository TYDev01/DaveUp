// Work that runs by the clock: messages sent later, meetings that repeat, meeting reminders,
// greetings on the day, push alerts for critical announcements, opening and
// reminding about monthly checks, the weekly leader brief, invitations to join
// an organization, deleting the accounts whose waiting period is over, and noticing late backups. Each job is safe to run on several instances.
import { watchBackups } from "./backups";
import { deleteDue } from "../modules/account";
import { pushDueAnnouncements } from "../modules/announcements";
import { greetToday } from "../modules/celebrations";
import { remindChecks } from "../modules/cycles";
import { clearOldInvites, sendInvites } from "../modules/member-invites";
import { sendBriefs } from "../modules/insight";
import { sendDue } from "../modules/outbox";
import { extendSeries, remindMeetings } from "../modules/space-meetings";

export function startClockWorker(intervalMs = 15_000): () => Promise<void> {
  let running: Promise<unknown> | null = null;
  const safe = (name: string, job: () => Promise<unknown>) => job().catch((err) => console.error(`[clock] ${name}:`, err instanceof Error ? err.message : err));
  // Jobs measured in days need not run every tick.
  const lastRun = new Map<string, number>();
  const every = (ms: number, name: string, job: () => Promise<unknown>) => {
    if (Date.now() - (lastRun.get(name) ?? 0) < ms) return;
    lastRun.set(name, Date.now());
    return safe(name, job);
  };
  const tick = () => {
    if (running) return; // never overlap
    running = (async () => {
      await safe("scheduled messages", sendDue);
      await safe("member invitations", sendInvites);
      await safe("meeting reminders", remindMeetings);
      await safe("celebrations", greetToday);
      await safe("critical announcements", pushDueAnnouncements);
      await every(60 * 60_000, "meetings that repeat", extendSeries);
      await every(10 * 60_000, "monthly checks", remindChecks);
      await every(10 * 60_000, "leader brief", sendBriefs);
      await every(10 * 60_000, "account deletions", deleteDue);
      await every(60 * 60_000, "late backups", watchBackups);
      await every(6 * 3_600_000, "old invitations", clearOldInvites);
    })().finally(() => (running = null));
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
