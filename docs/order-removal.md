# Permanent order removal

- The **Remove orders** permission (`orders:delete`) is separate from cancelling orders. Only owners receive it by default. Staff also need `orders:view`.
- `POST /api/v1/orders/remove` accepts 1–100 saved order IDs and a required reason (maximum 200 characters).
- All IDs must belong to the current restaurant and working branch. The complete batch is committed together or not at all. Repeating the same request never applies a financial adjustment twice.
- Removal is irreversible in operational screens. A cancelled tombstone preserves the original invoice reference, invoice verification, order contents and offline client ID. Normal lists, history, and sales exclude it.
- Paid sales and customer counters are excluded; only the khata amount of a split payment is reversed. Existing cancelled orders and manually reversed khata charges are not reversed a second time. Existing payments remain recorded in audit; **this is not a payment-provider refund**. Where original legacy khata charges cannot be uniquely linked, the service refuses the whole batch instead of guessing.
- Each removal writes an audit entry, including its actor, reason, prior status, payment details and bookkeeping adjustment. Pending printer jobs are failed, and active kitchen orders receive a cancellation slip after commit (printer failures are logged).

## Release prerequisite

MongoDB must be configured as a transaction-capable replica set or sharded deployment. Standalone MongoDB cannot atomically commit multiple documents. The endpoint responds with 503 and makes no changes if this prerequisite is missing. Verify production topology and backup/recovery before enabling staff access.

Deploy the backend before the web and mobile clients. Old app versions may temporarily display removed orders as cancelled until their next full refresh; subsequent reads omit them and server-side mutation routes reject them.

Run the backend CI suite including `tests/order_remove.test.ts` (replica-set integration tests) and the standalone permission/refusal cases in `tests/backend.test.ts`. Confirm the UI on an actual device and verify a sandbox paid, unpaid, cancelled, and split-khata batch before going live.
