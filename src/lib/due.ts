// Bills are due the day they are issued: tenants pay right after the bill comes out.
// Monthly bills used to get a due date in the next month (lease.dueDay, e.g. a December bill due
// 5 January), so a late room still showed "รอจ่าย" instead of "เลยกำหนด" and the bill link told the
// tenant to pay next month. New bills take the issue date; open bills issued before this can be
// moved once from the app (ops.dueOnIssue).

type OpenBill = { status: string; issueDate: string; dueDate: string };

/** Open bills whose due date is still later than the day they were issued. */
export function billsDueLater<T extends OpenBill>(bills: T[]): T[] {
  return bills.filter((b) => (b.status === "unpaid" || b.status === "partial") && b.issueDate && b.dueDate > b.issueDate);
}
