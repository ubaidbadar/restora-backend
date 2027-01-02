import { clockOf } from '@shared/clock';
import MenuItem from '../models/menu_item';
import PrintAgent, { type IPrinter } from '../models/print_agent';
import PrintJob from '../models/print_job';
import type { IOrder } from '../models/order';
import { toObjectId } from './auth_users';
import { getMarket, getTenantId } from '../middlewares/tenant_context';

/**
 * Makes the slips of an order for the printers of its branch that print `kind`: a kitchen slip per kitchen printer (only
 * its categories' dishes), or the receipt on the receipt printer. `auto` slips are made once per order and printer, so an
 * order syncing twice or accepted twice prints once; a reprint (`auto` false) always makes a new one.
 * Answers how many slips were queued. One read finds the agents and the dishes' categories together.
 * `change` makes a slip of those dishes headed with its label after the token: only what changed after an edit (see
 * kitchen_changes) as "#12 CHANGED", or a reprint as "#12 REPRINT". Its `key` keeps it apart from the order's first slip.
 */
export default async function queuePrintJobs(
  order: IOrder,
  kind: 'kitchen' | 'receipt',
  header: Record<string, unknown>,
  auto: boolean,
  change?: { items: IOrder['items']; label: string; key: string },
  jobIds?: string[]
) {
  const lines = change?.items ?? order.items;
  if (!lines.length) return 0;
  if (kind === 'kitchen' && change && lines.every(item => item.name.startsWith('ALREADY SENT '))) return 0;
  const itemIds = lines.map((item) => toObjectId(item.itemId)).filter((id) => id !== null);
  const agents = await PrintAgent.aggregate<{ _id: unknown; printers: IPrinter[]; dishes: { _id: unknown; categoryId: string }[] }>([
    { $match: { branchId: order.branchId, client: 'desktop', // Automatic kitchen slips retain offline delivery. Manual jobs need a recent heartbeat.
      lastSeenAt: auto ? { $exists: true } : { $gte: new Date(Date.now() - 60_000).toISOString() } } },
    { $lookup: { from: MenuItem.collection.collectionName, pipeline: [{ $match: { restaurantId: getTenantId(), _id: { $in: itemIds } } }, { $project: { categoryId: 1 } }], as: 'dishes' } },
  ]);

  const categoryOf = (itemId: string, dishes: { _id: unknown; categoryId: string }[]) => dishes.find((dish) => String(dish._id) === itemId)?.categoryId;
  const snapshot = JSON.parse(JSON.stringify(order)) as Record<string, unknown> & { items: IOrder['items'] };
  const createdAt = new Date(String(snapshot.createdAt ?? ''));
  const { timeZone, hour12 } = getMarket();
  if (Number.isFinite(createdAt.getTime())) snapshot.receiptDate = clockOf(timeZone, 'en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12,
  }).format(createdAt);
  // The token is printed as it is, so every agent, also one installed before changes, prints the label.
  if (change) snapshot.dailyToken = `${order.dailyToken} ${change.label}`;
  const orderKey = (order.clientId || String(order._id)) + (change ? `~${change.key}` : '');

  const jobs = agents.flatMap((agent) =>
    agent.printers
      .filter((printer) => printer.present && printer.prints.includes(kind))
      .flatMap((printer) => {
        // A kitchen printer with categories gets only their dishes; a slip with no dish is not printed.
        const items = kind === 'kitchen' && printer.categoryIds.length ? lines.filter((item) => printer.categoryIds.includes(categoryOf(item.itemId, agent.dishes) ?? '')) : lines;
        if (!items.length) return [];
        // A station sees unchanged dishes only for context when at least one of its own dishes changed.
        if (kind === 'kitchen' && change && items.every(item => item.name.startsWith('ALREADY SENT '))) return [];
        const agentId = String(agent._id);
        return [
          {
            branchId: order.branchId,
            agentId,
            printer: printer.systemName,
            kind,
            orderId: String(order._id),
            orderKey,
            width: printer.width,
            copies: printer.copies,
            order: { ...snapshot, items: JSON.parse(JSON.stringify(items)) },
            header: kind === 'receipt' ? header : { ...header, logo: undefined },
            autoKey: auto ? `${agentId}|${printer.systemName}|${kind}|${orderKey}` : undefined,
          },
        ];
      })
  );
  if (!jobs.length) return 0;

  // ordered: false, so the slips already made (duplicate autoKey) are skipped and the rest are still queued.
  try {
    const saved = await PrintJob.insertMany(jobs, { ordered: false });
    jobIds?.push(...saved.map(job => String(job._id)));
    return saved.length;
  } catch (err) {
    if (!auto) throw err; // A partial manual insert must never trigger a second browser print.
    const written = (err as { insertedDocs?: unknown[] }).insertedDocs;
    if ((err as { code?: number }).code === 11000 || written) return written?.length ?? 0;
    throw err;
  }
}
