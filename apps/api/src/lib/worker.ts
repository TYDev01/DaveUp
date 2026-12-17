// Work that runs by the clock: messages sent later, meeting reminders,
// greetings on the day. Each job is safe to run on several instances.
import { greetToday } from "../modules/celebrations";
import { sendDue } from "../modules/outbox";
import { remindMeetings } from "../modules/space-meetings";

export function startClockWorker(intervalMs = 15_000): () => Promise<void> {
  let running: Promise<unknown> | null = null;
  const safe = (name: string, job: () => Promise<unknown>) => job().catch((err) => console.error(`[clock] ${name}:`, err instanceof Error ? err.message : err));
  const tick = () => {
    if (running) return; // never overlap
    running = (async () => {
      await safe("scheduled messages", sendDue);
      await safe("meeting reminders", remindMeetings);
      await safe("celebrations", greetToday);
    })().finally(() => (running = null));
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
