import { describe, expect, test } from "bun:test";
import { startupStatus } from "../src/start";

describe("startupStatus", () => {
  test("holds a synced cache at load_extensions until extensions settle", () => {
    const synced = { ready: true, syncing: false, phase: "ready", progress: 1, message: "cache ready" };
    expect(startupStatus(synced, false)).toEqual({
      ready: false,
      syncing: true,
      phase: "load_extensions",
      message: "loading extensions…",
    });
    expect(startupStatus(synced, true)).toEqual(synced);
  });

  test("passes cache sync progress through unchanged", () => {
    const syncing = { ready: false, syncing: true, phase: "reconcile", progress: 0.3 };
    expect(startupStatus(syncing, false)).toEqual(syncing);
  });
});
