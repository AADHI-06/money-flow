import { describe, expect, it } from "vitest";

import {
  allocateSplit,
  formatPercent,
  parsePercent,
  type SplitInput,
  type SplitMethod,
} from "@/lib/money/splits";

import { parseParticipants } from "@/modules/splits/schemas";

import fixture from "../fixtures/split-allocation.json";

type Case = {
  name: string;
  total: string;
  method: SplitMethod;
  participants: { id: string; value?: string }[];
  expected?: { id: string; share: string; remainder: boolean }[];
  error?: boolean;
};

const ids = fixture.ids as Record<string, string>;
const toInputs = (c: Case): SplitInput[] =>
  c.participants.map((p) => ({
    memberId: ids[p.id]!,
    value: p.value === undefined ? undefined : BigInt(p.value),
  }));

describe("allocateSplit: shared fixture cases (ADR 0006 §3)", () => {
  it.each(fixture.cases as Case[])("$name", (c) => {
    const result = allocateSplit(BigInt(c.total), c.method, toInputs(c));
    if (c.error) {
      expect(result.ok).toBe(false);
      return;
    }
    if (!result.ok) throw new Error(result.error);
    expect(
      result.shares.map((s) => ({
        id: s.memberId,
        share: s.sharePaise.toString(),
        remainder: s.gotRemainder,
      })),
    ).toEqual(c.expected!.map((e) => ({ ...e, id: ids[e.id] })));
    expect(result.shares.map((s) => s.position)).toEqual(
      c.expected!.map((_, i) => i + 1),
    );
  });
});

/** Small deterministic PRNG (mulberry32) so failures are reproducible. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const uuid = (next: () => number) =>
  "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () =>
    Math.floor(next() * 16).toString(16),
  );

describe("allocateSplit: properties over random inputs", () => {
  const next = rng(20261208);

  for (let run = 0; run < 400; run++) {
    const n = 1 + Math.floor(next() * 12);
    const total = BigInt(n + Math.floor(next() * 5_000_000));
    const people = Array.from({ length: n }, () => uuid(next));
    const method = (["equal", "percentage", "weights"] as const)[run % 3]!;

    let inputs: SplitInput[];
    if (method === "equal") {
      inputs = people.map((memberId) => ({ memberId }));
    } else if (method === "weights") {
      inputs = people.map((memberId) => ({
        memberId,
        value: BigInt(1 + Math.floor(next() * 1000)),
      }));
    } else {
      // Random basis points summing to 10 000, each at least 1.
      const cuts = Array.from({ length: n - 1 }, () => 1 + Math.floor(next() * 9_999))
        .sort((a, b) => a - b)
        .filter((v, i, all) => i === 0 || v !== all[i - 1]);
      const points = [0, ...cuts, 10_000];
      if (points.length !== n + 1) continue; // duplicate cut; skip this draw
      inputs = people.map((memberId, i) => ({
        memberId,
        value: BigInt(points[i + 1]! - points[i]!),
      }));
    }

    it(`run ${run}: ${method}, ${n} people, ${total} paise`, () => {
      const result = allocateSplit(total, method, inputs);
      if (!result.ok) {
        // Only a zero share may refuse a valid draw.
        expect(result.error).toMatch(/at least ₹0.01/);
        return;
      }
      const shares = result.shares.map((s) => s.sharePaise);
      // Sum is exact.
      expect(shares.reduce((a, b) => a + b, 0n)).toBe(total);
      // Deterministic, and independent of input order.
      const again = allocateSplit(total, method, [...inputs].reverse());
      expect(again).toEqual(result);
      // Stable order is ascending id.
      const sorted = [...people].sort();
      expect(result.shares.map((s) => s.memberId)).toEqual(sorted);
      // Fewer leftover paise than participants.
      expect(result.shares.filter((s) => s.gotRemainder).length).toBeLessThan(n);
      if (method === "equal") {
        const max = shares.reduce((a, b) => (a > b ? a : b));
        const min = shares.reduce((a, b) => (a < b ? a : b));
        expect(max - min <= 1n).toBe(true);
      } else {
        // Each share is within 1 paisa of its exact proportion.
        const weights = result.shares.map((s) => s.inputValue!);
        const w = weights.reduce((a, b) => a + b, 0n);
        result.shares.forEach((s, i) => {
          const floor = (total * weights[i]!) / w;
          expect(s.sharePaise === floor || s.sharePaise === floor + 1n).toBe(true);
        });
      }
    });
  }
});

describe("parsePercent / formatPercent", () => {
  it.each([
    ["33.33", 3333n],
    ["50", 5000n],
    ["12.5", 1250n],
    ["100", 10000n],
    ["0.01%", 1n],
  ])("%s → %s basis points", (input, expected) => {
    expect(parsePercent(input)).toBe(expected);
  });
  it.each(["", "abc", "1.234", "-5", "1e2", "1000"])("rejects %j", (input) => {
    expect(parsePercent(input)).toBeNull();
  });
  it("formats", () => {
    expect(formatPercent(3333n)).toBe("33.33%");
    expect(formatPercent(5000n)).toBe("50%");
    expect(formatPercent(1250n)).toBe("12.50%");
  });
});

describe("parseParticipants (form input)", () => {
  const a = "10000000-0000-4000-8000-000000000001";
  const b = "20000000-0000-4000-8000-000000000002";
  const form = (entries: [string, string][]) => {
    const fd = new FormData();
    for (const [k, v] of entries) fd.append(k, v);
    return fd;
  };

  it("parses percentages typed by the user into basis points", () => {
    const result = parseParticipants(
      form([
        ["participant", a],
        ["participant", b],
        [`value_${a}`, "33.33"],
        [`value_${b}`, "66.67"],
      ]),
      "percentage",
      100_00n,
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.rpc).toEqual([
      { member_id: a, value: "3333" },
      { member_id: b, value: "6667" },
    ]);
    expect(result.shares.map((s) => s.sharePaise)).toEqual([33_33n, 66_67n]);
  });

  it("parses exact rupee amounts into paise", () => {
    const result = parseParticipants(
      form([
        ["participant", a],
        ["participant", b],
        [`value_${a}`, "1,000.50"],
        [`value_${b}`, "99.50"],
      ]),
      "exact",
      1_100_00n,
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.rpc).toEqual([
      { member_id: a, value: "100050" },
      { member_id: b, value: "9950" },
    ]);
  });

  it("ignores values for unticked people and dedupes ticks", () => {
    const result = parseParticipants(
      form([
        ["participant", a],
        ["participant", a],
        [`value_${b}`, "abc"],
      ]),
      "equal",
      5n,
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.rpc).toEqual([{ member_id: a }]);
  });

  it.each([
    ["nobody ticked", [], "equal", /Choose who shares/],
    ["a bad id", [["participant", "not-a-uuid"]], "equal", /Invalid selection/],
    ["a missing weight", [["participant", a]], "weights", /whole-number share/],
    [
      "percentages not adding up",
      [
        ["participant", a],
        [`value_${a}`, "50"],
      ],
      "percentage",
      /add up to 100%/,
    ],
  ] as const)("refuses %s", (_name, entries, method, message) => {
    const result = parseParticipants(
      form(entries as unknown as [string, string][]),
      method,
      1_000n,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });
});
