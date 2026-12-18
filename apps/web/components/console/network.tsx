"use client";
// A branch's view of its network: where its seats come from, and asking to
// leave. Shown on the Network page and under Plan and billing.
import { useState } from "react";
import type { NetworkBranchDto, NetworkDto } from "@daveup/shared";
import { Button, Card, ErrorText, Eyebrow, Field, inputClass } from "@/components/ui";
import { fmtDate } from "@/components/console/billing";
import { api, useAction } from "@/lib/api";

export function NetworkBranchCard({ n, onChange }: { n: NetworkBranchDto; onChange: (d: NetworkDto) => void }) {
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const { busy, error, run } = useAction();
  const act = (method: "POST" | "DELETE", body?: unknown) =>
    run(async () => {
      onChange(await api<NetworkDto>("/network/leave", { method, body }));
      setAsking(false);
      setNote("");
    });

  return (
    <Card className="mb-4">
      <Eyebrow className="mb-1">Network</Eyebrow>
      <p className="text-[15px] font-semibold text-ink">Part of the {n.networkName} network</p>
      <p className="mt-0.5 text-[14px] text-ink-muted">
        {n.seats === null ? "No limit on leader seats" : `${n.seats} leader seats from the network`}, {n.leadersInUse} in use. Joined {fmtDate(n.joinedAt)}. For more seats, ask the network's owner.
      </p>
      <p className="mt-1 text-[13px] text-ink-muted">The network sees your seat count and member total only, never journals, prayer requests, assessment answers or messages.</p>
      <ErrorText>{error}</ErrorText>
      {n.leaveRequest ? (
        <div className="mt-3 rounded-xl bg-surface p-3 text-[14px] text-ink">
          You asked to leave on {fmtDate(n.leaveRequest.at)}. The network's owner will approve it or keep you in the network.{" "}
          <button className="font-semibold text-brand underline" disabled={busy} onClick={() => void act("DELETE")}>
            Take back the request
          </button>
        </div>
      ) : asking ? (
        <form
          className="mt-3"
          onSubmit={(e) => {
            e.preventDefault();
            void act("POST", { note });
          }}
        >
          <p className="mb-2 text-[14px] text-ink">If the owner approves, your organization keeps its members and spaces and moves to Basic. You can then choose its own plan.</p>
          <Field label="A note for the network's owner (optional)">
            <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              Ask to leave
            </Button>
            <Button type="button" variant="secondary" onClick={() => setAsking(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <button className="mt-3 text-[14px] font-semibold text-ink-muted underline" onClick={() => setAsking(true)}>
          Ask to leave the network
        </button>
      )}
    </Card>
  );
}
