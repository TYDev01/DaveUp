import { describe, expect, it } from "vitest";
import { BillingSelectionSchema, addInterval, changeStartsNow, limitsFor, naira, periodPrice, subscriptionLabel, unusedCredit } from "./billing";

describe("per-leader prices", () => {
  it("charges per leader seat, plus member packs", () => {
    expect(periodPrice({ plan: "pro", interval: "month", seats: 5, memberPacks: 0 })).toBe(25_000_00);
    expect(periodPrice({ plan: "pro", interval: "month", seats: 5, memberPacks: 2 })).toBe(28_600_00);
    expect(periodPrice({ plan: "pro", interval: "month", seats: 25, memberPacks: 0 })).toBe(125_000_00);
    expect(periodPrice({ plan: "campus", interval: "month", seats: 10, memberPacks: 0 })).toBe(25_000_00);
    expect(periodPrice({ plan: "basic", interval: "month", seats: 1, memberPacks: 0 })).toBe(0);
  });

  it("charges the yearly seat price, and 10 months for packs", () => {
    expect(periodPrice({ plan: "pro", interval: "year", seats: 5, memberPacks: 1 })).toBe(250_000_00 + 18_000_00);
  });

  it("formats Naira", () => {
    expect(naira(5_000_00)).toBe("₦5,000");
  });

  it("sells Pro from 5 leaders in groups of 5, Basic at its fixed size, and Standard no more", () => {
    const ok = (plan: string, seats: number) => BillingSelectionSchema.safeParse({ plan, interval: "month", seats, memberPacks: 0 }).success;
    expect(ok("pro", 5)).toBe(true);
    expect(ok("pro", 10)).toBe(true);
    expect(ok("pro", 500)).toBe(true);
    expect(ok("pro", 1)).toBe(false);
    expect(ok("pro", 4)).toBe(false);
    expect(ok("pro", 7)).toBe(false);
    expect(ok("basic", 1)).toBe(true);
    expect(ok("basic", 2)).toBe(false);
    expect(ok("standard", 5)).toBe(false);
    expect(ok("campus", 10)).toBe(false);
  });
});

describe("plan limits", () => {
  it("gives 12 members per leader plus packs, and leaves cells unlimited", () => {
    expect(limitsFor("basic", 1, 0)).toEqual({ disciplers: 1, disciples: 3, cells: null });
    expect(limitsFor("pro", 5, 0)).toEqual({ disciplers: 5, disciples: 60, cells: null });
    expect(limitsFor("pro", 5, 2)).toEqual({ disciplers: 5, disciples: 84, cells: null });
    expect(limitsFor("network", 0, 0)).toEqual({ disciplers: null, disciples: null, cells: null });
  });

  it("labels a subscription", () => {
    expect(subscriptionLabel("pro", 10, 2)).toBe("Pro, 10 leaders and 2 member packs");
    expect(subscriptionLabel("basic", 1, 0)).toBe("Basic");
  });
});

describe("changing plan", () => {
  const std = { plan: "pro" as const, seats: 5, memberPacks: 0, interval: "month" as const };
  it("starts upgrades now and keeps downgrades for the end of the period", () => {
    expect(changeStartsNow(std, { ...std, seats: 6 })).toBe(true);
    expect(changeStartsNow(std, { ...std, memberPacks: 1 })).toBe(true);
    expect(changeStartsNow(std, { ...std, interval: "year" })).toBe(true);
    expect(changeStartsNow(std, { ...std, plan: "network", seats: 100 })).toBe(true);
    expect(changeStartsNow({ ...std, seats: 8 }, std)).toBe(false);
    expect(changeStartsNow({ ...std, seats: 8 }, { ...std, seats: 6, memberPacks: 3 })).toBe(false);
    expect(changeStartsNow(std, { plan: "basic", seats: 1, memberPacks: 0, interval: "month" })).toBe(false);
    expect(changeStartsNow({ ...std, interval: "year" }, { ...std, seats: 9 })).toBe(false);
    expect(changeStartsNow({ plan: "basic", seats: 1, memberPacks: 0, interval: null }, std)).toBe(true);
  });

  it("credits the unused part of the current period", () => {
    const start = new Date("2026-11-01T00:00:00Z");
    const end = addInterval(start, "month");
    expect(end.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    const half = new Date((start.getTime() + end.getTime()) / 2);
    expect(unusedCredit(25_000_00, start, end, half)).toBe(12_500_00);
    expect(unusedCredit(25_000_00, start, end, end)).toBe(0);
  });
});
