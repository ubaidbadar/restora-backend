import resolveBranchId from '../utils/resolve_branch';
import PrintJob from '../models/print_job';
import type { Context } from 'hono';
import Order from '../models/order';
import httpError from '../utils/http_error';
import printHeader from '../utils/print_header';
import queuePrintJobs from '../utils/queue_print_jobs';

/** Print (or print again) an order's kitchen slips or receipt on the branch's printers. 409 when no printer is set up for it, so the app prints in the browser instead. */
export async function createPrintJob(c: Context) {
  const { orderId, kind, layout } = c.get('validatedJson') as { orderId: string; kind: 'kitchen' | 'receipt'; layout?: 'light' | 'professional' };
  const order = await Order.findById(orderId).catch(() => null);
  if (!order || order.removedAt) throw httpError(404, 'Order not found');

  await resolveBranchId(c, order.branchId);
  // A kitchen slip asked for again says REPRINT, so the kitchen does not cook it twice. A receipt says when the order
  // was changed or cancelled after it was placed.
  const label = kind === 'kitchen' ? 'REPRINT' : order.status === 'cancelled' ? 'CANCELLED' : order.editedAt ? 'UPDATED' : '';
  const jobIds: string[] = [];
  const queued = await queuePrintJobs(order, kind, { ...printHeader(c), layout }, false, label ? { items: order.items, label, key: label.toLowerCase() } : undefined, jobIds);
  if (!queued) return c.json({ message: `No online desktop printer is available for ${kind === 'kitchen' ? 'kitchen slips' : 'receipts'}`, queued: 0 }, 409);
  return c.json({ queued, jobIds }, 201);
}

async function status(c: Context) {
  const ids = (c.req.query('ids') ?? '').split(',');
  if (ids.length > 50 || ids.some(id => !/^[a-f0-9]{24}$/i.test(id))) throw httpError(400, 'Invalid print jobs');
  const branchId = await resolveBranchId(c);
  const jobs = await PrintJob.find({ _id: { $in: ids }, branchId }).select('status').lean();
  if (jobs.length !== ids.length) throw httpError(404, 'Print jobs not found');
  c.header('Cache-Control', 'no-store');
  return c.json({ status: jobs.every(job => job.status === 'printed') ? 'submitted'
    : jobs.some(job => job.status === 'failed') ? 'failed' : 'pending' });
}

export default { create: createPrintJob, status };
