// "Your Line" on Home (V3): you at the centre, your discipler beside you, the
// people you disciple around you, and how far the line reaches below them.
import type { RelationshipStatus } from "./domain";
import { MAX_ACTIVE_DISCIPLES } from "./domain";

/** Relationships that make someone part of a line: accepted, whether started, running or paused. */
export const LINE_STATUSES = ["accepted_baseline_pending", "active", "paused"] as const satisfies readonly RelationshipStatus[];

/** Three generations of full lines: 12 x 12 x 12. */
export const LINE_TRYBE_MAX = MAX_ACTIVE_DISCIPLES ** 3;

/** Favourites shown on the inner ring, chosen by each person and kept on their membership. */
export const LINE_MAX_FAVORITES = 3;

/** PUT /line/favorites: people from your own line, in inner-ring order. */
export interface LineFavoritesInput {
  personIds: string[];
}

export interface LinePersonDto {
  personId: string;
  fullName: string;
  /** Only for people in your own relationships; null deeper in the line. */
  relationshipId: string | null;
  status: RelationshipStatus | null;
  /** How many people this person disciples directly. */
  disciples: number;
}

export interface LineStatsDto {
  /** People discipled directly. */
  line: number;
  cap: number;
  /** Of those, how many disciple others. */
  reproducing: number;
  /** Levels below the person at the centre (their own line is 1). */
  generations: number;
  /** Everyone below the person at the centre, across all generations. */
  trybe: number;
  trybeMax: number;
}

/** GET /line: your own line. */
export interface LineDto {
  discipler: LinePersonDto | null;
  line: LinePersonDto[];
  stats: LineStatsDto;
  /** Your inner-ring favourites, all still in your line; null until you choose. */
  favorites: string[] | null;
}

/** GET /line/scores: for each relationship in your line, its last two revealed points (oldest first). */
export type LineScoresDto = Record<string, import("./api-types").ProgressPointDto[]>;

/** GET /line/:personId: the line of someone below you. Names and counts only, no growth details. */
export interface LineBranchDto {
  person: { personId: string; fullName: string; generation: number };
  /** Who discipled them: you, or someone in your line. */
  parent: { personId: string; fullName: string; isMe: boolean };
  line: LinePersonDto[];
  stats: LineStatsDto;
}
