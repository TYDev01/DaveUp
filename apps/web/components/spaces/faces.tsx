"use client";
// Which face, name and line of text a conversation has in a list or header.
import type { ConversationSummaryDto } from "@daveup/shared";
import { Av, GroupAv, PURPOSE, SPACE_LABEL, SpaceAv, Tile } from "./kit";

type Conv = Pick<ConversationSummaryDto, "kind" | "title" | "otherPersonId" | "spaceId" | "spaceKind" | "photoVersion" | "emoji">;

export function ConvAv({ c, s = 44 }: { c: Conv; s?: number }) {
  if (c.kind === "direct") return <Av id={c.otherPersonId} name={c.title} s={s} />;
  if (c.kind === "group" || !c.spaceId || !c.spaceKind) return <GroupAv s={s} />;
  return <SpaceAv id={c.spaceId} kind={c.spaceKind} photo={c.photoVersion} s={s} />;
}
/** A topic shows its emoji in its own header. */
export const HeadAv = ({ c, s = 42 }: { c: Conv; s?: number }) => (c.kind === "topic" ? <Tile s={s}>{c.emoji ?? "💬"}</Tile> : <ConvAv c={c} s={s} />);

export const nameOf = (c: ConversationSummaryDto) => (c.kind === "channel" || c.kind === "topic" ? (c.spaceName ?? c.title) : c.title);
/** "#sunday-shoot › Gear", or nothing for a space's own chat. */
export function placeOf(c: ConversationSummaryDto, all: ConversationSummaryDto[]): string | null {
  if (c.kind === "channel") return `#${c.title}`;
  if (c.kind === "topic") {
    const ch = all.find((x) => x.id === c.parentId);
    return ch ? `#${ch.title} › ${c.title}` : c.title;
  }
  return c.spaceKind && all.some((x) => x.parentId === c.id) ? "#general" : null;
}
export const kindLine = (c: { kind: string; spaceKind?: ConversationSummaryDto["spaceKind"]; purpose?: "fellowship" | "project" }) =>
  c.spaceKind === "cell" ? PURPOSE[c.purpose ?? "fellowship"] : c.spaceKind ? SPACE_LABEL[c.spaceKind] : c.kind === "group" ? "Group" : "Direct message";
