import { describe, expect, it, vi } from "vitest";
import { MemoryStore, SingleFlight, hashKey } from "../src/cache.js";

describe("MemoryStore", () => {
  it("hit then miss after expiry", () => {
    vi.useFakeTimers();
    const store = new MemoryStore(10);
    store.set("k", "v", 100);
    expect(store.get("k")).toBe("v");
    vi.advanceTimersByTime(101);
    expect(store.get("k")).toBeUndefined();
    vi.useRealTimers();
  });

  it("LRU evicts the least-recently-used entry beyond maxEntries", () => {
    const store = new MemoryStore(2);
    store.set("a", 1, 10_000);
    store.set("b", 2, 10_000);
    store.get("a"); // touch a -> b becomes least-recently-used
    store.set("c", 3, 10_000); // evicts b
    expect(store.get("a")).toBe(1);
    expect(store.get("b")).toBeUndefined();
    expect(store.get("c")).toBe(3);
  });

  it("clear with a pattern only removes matching keys", () => {
    const store = new MemoryStore(10);
    store.set("adapter:abc", 1, 10_000);
    store.set("adapter:def", 2, 10_000);
    store.set("other:xyz", 3, 10_000);
    store.clear(/^adapter:/);
    expect(store.get("adapter:abc")).toBeUndefined();
    expect(store.get("other:xyz")).toBe(3);
  });
});

describe("hashKey", () => {
  it("is deterministic for identical inputs", () => {
    expect(hashKey("a", "SELECT 1", [1, "x"])).toBe(hashKey("a", "SELECT 1", [1, "x"]));
  });

  it("differs when params differ", () => {
    expect(hashKey("a", "SELECT 1", [1])).not.toBe(hashKey("a", "SELECT 1", [2]));
  });
});

describe("SingleFlight", () => {
  it("collapses N concurrent identical calls into one execution", async () => {
    const flight = new SingleFlight();
    let calls = 0;
    const fn = async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return "result";
    };
    const results = await Promise.all(
      Array.from({ length: 5 }, () => flight.run("key", fn)),
    );
    expect(calls).toBe(1);
    expect(results).toEqual(["result", "result", "result", "result", "result"]);
  });

  it("a second call after the first resolves runs again", async () => {
    const flight = new SingleFlight();
    let calls = 0;
    const fn = async () => {
      calls += 1;
      return calls;
    };
    const first = await flight.run("key", fn);
    const second = await flight.run("key", fn);
    expect(first).toBe(1);
    expect(second).toBe(2);
  });
});
