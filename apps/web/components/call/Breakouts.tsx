"use client";
// Breakout rooms on the call screen: the bar under the header, and the leader's
// controls in the Host tab. Moving between rooms is in CallProvider.tsx.
import { useState } from "react";
import { BREAKOUT_MAX_ROOMS, type BreakoutsDto } from "@daveup/shared";
import { Av, Btn, Row } from "../spaces/kit";

export interface Rooms {
  state: BreakoutsDto;
  /** Where you are now. 0: the call itself. */
  here: number;
  moving: boolean;
  enter: (room: number) => void;
  start: (rooms: number, people: { personId: string; room: number }[]) => Promise<void>;
  move: (personId: string, room: number) => void;
  close: () => Promise<void>;
}
export const NO_ROOMS: BreakoutsDto = { rooms: 0, round: 0, mine: 0, people: [] };

export function RoomsBar({ r, leads }: { r: Rooms; leads: boolean }) {
  const { rooms, mine } = r.state;
  if (!rooms) return null;
  return (
    <div className="mx-door" role="status">
      <b>{r.here ? `You are in Room ${r.here}` : mine ? `You left Room ${mine}` : `${rooms} breakout rooms are open`}</b>
      {r.here > 0 && <button type="button" disabled={r.moving} onClick={() => r.enter(0)}>Main call</button>}
      {!r.here && mine > 0 && <button type="button" className={leads ? "" : "pr"} disabled={r.moving} onClick={() => r.enter(mine)}>Back to Room {mine}</button>}
      {leads && <button type="button" className="pr" onClick={() => void r.close()}>Close rooms</button>}
    </div>
  );
}

interface Someone { id: string; name: string; leader: boolean }

/** Everyone in turn, in a random order, so the rooms are as even as they can be. */
export function share(ids: string[], rooms: number): Record<string, number> {
  const l = [...ids];
  for (let i = l.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [l[i], l[j]] = [l[j]!, l[i]!];
  }
  return Object.fromEntries(l.map((id, i) => [id, (i % rooms) + 1]));
}

function Where({ name, value, rooms, onChange }: { name: string; value: number; rooms: number; onChange: (n: number) => void }) {
  return (
    <select aria-label={`Room for ${name}`} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ width: "auto", minWidth: 118, flex: "none" }}>
      <option value={0}>Main call</option>
      {Array.from({ length: rooms }, (_, i) => (
        <option key={i + 1} value={i + 1}>Room {i + 1}</option>
      ))}
    </select>
  );
}

export function RoomsHost({ r, people, me }: { r: Rooms; people: Someone[]; me: Someone }) {
  const [rooms, setRooms] = useState(2);
  const [put, setPut] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const wait = (p: Promise<void>) => {
    setBusy(true);
    void p.finally(() => setBusy(false));
  };

  if (r.state.rooms)
    return (
      <>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, padding: "0 16px" }}>
          {Array.from({ length: r.state.rooms }, (_, i) => i + 1).map((n) => {
            const count = r.state.people.filter((p) => p.room === n).length;
            return (
              <Btn key={n} small alt disabled={r.moving || r.here === n} onClick={() => r.enter(n)}>
                {r.here === n ? `You are in Room ${n}` : `Visit Room ${n}`} · {count}
              </Btn>
            );
          })}
        </div>
        <div style={{ height: 8 }} />
        {r.state.people.map((p) => (
          <Row key={p.personId} lead={<Av id={p.personId} name={p.fullName} s={40} />} title={p.personId === me.id ? "You" : p.fullName} end={<Where name={p.fullName} value={p.room} rooms={r.state.rooms} onChange={(n) => r.move(p.personId, n)} />} />
        ))}
        <div style={{ padding: "8px 16px 0" }}>
          <Btn danger disabled={busy} onClick={() => wait(r.close())}>Close rooms and bring everyone back</Btn>
        </div>
      </>
    );

  const all = [...people, me];
  const members = people.filter((p) => !p.leader);
  // People who have left, or a room that was taken away.
  const placed = all.flatMap((p) => (put[p.id] && put[p.id]! <= rooms ? [{ personId: p.id, room: put[p.id]! }] : []));
  const count = (n: number) => {
    setRooms(n);
    setPut((x) => Object.fromEntries(Object.entries(x).filter(([, room]) => room <= n)));
  };
  return (
    <>
      <p className="mx-h" style={{ marginTop: 0 }}>Split the call into smaller rooms so groups can talk separately. When you close the rooms, everyone returns to this call.</p>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 16px 0" }}>
        <Btn small alt disabled={rooms <= 2} onClick={() => count(rooms - 1)}><span aria-label="Fewer rooms">−</span></Btn>
        <b aria-live="polite" style={{ minWidth: 72, textAlign: "center" }}>{rooms} rooms</b>
        <Btn small alt disabled={rooms >= BREAKOUT_MAX_ROOMS} onClick={() => count(rooms + 1)}><span aria-label="More rooms">+</span></Btn>
        <span style={{ flex: 1 }} />
        <Btn small alt disabled={!people.length} onClick={() => setPut(share((members.length ? members : people).map((p) => p.id), rooms))}>Assign randomly</Btn>
      </div>
      <div style={{ height: 6 }} />
      {all.map((p) => (
        <Row key={p.id} lead={<Av id={p.id} name={p.name} s={40} />} title={p.id === me.id ? "You" : p.name} sub={p.leader ? "Leader" : undefined} end={<Where name={p.name} value={placed.find((x) => x.personId === p.id)?.room ?? 0} rooms={rooms} onChange={(n) => setPut((x) => ({ ...x, [p.id]: n }))} />} />
      ))}
      <div style={{ padding: "8px 16px 0" }}>
        <Btn disabled={busy || !placed.length} onClick={() => wait(r.start(rooms, placed))}>Start breakout rooms</Btn>
      </div>
      <p className="mx-h">Leaders can visit any room.</p>
    </>
  );
}
