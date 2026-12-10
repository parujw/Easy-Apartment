import { test } from "node:test";
import assert from "node:assert/strict";
import { billsDueLater } from "./due.ts";

test("only open bills due after their issue date need moving", () => {
  const bills = [
    { id: "dec", status: "unpaid", issueDate: "2026-12-28", dueDate: "2027-01-05" },
    { id: "part", status: "partial", issueDate: "2026-11-28", dueDate: "2026-12-05" },
    { id: "paid", status: "paid", issueDate: "2026-11-28", dueDate: "2026-12-05" },
    { id: "carried", status: "carried", issueDate: "2026-10-28", dueDate: "2026-11-05" },
    { id: "already", status: "unpaid", issueDate: "2026-12-28", dueDate: "2026-12-28" },
    { id: "earlier", status: "unpaid", issueDate: "2026-12-28", dueDate: "2026-12-20" },
  ];
  assert.deepEqual(billsDueLater(bills).map((b) => b.id), ["dec", "part"]);
});
