import { useEffect, useState } from 'react';
import type TableOrder from '../../types/table_order';
import formatRs from '../../utils/format_rs';

const labels = {
  pending: 'Waiting for confirmation',
  new: 'Confirmed',
  preparing: 'Preparing',
  ready: 'Ready',
  out_for_delivery: 'Out for delivery',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export default function OnlineStatus({ slug, id, token }: { slug: string; id: string; token: number }) {
  const [order, setOrder] = useState<Pick<TableOrder, 'status' | 'total'>>();
  const [error, setError] = useState('');
  useEffect(() => {
    const source = new EventSource('/api/v1/public/order/' + slug + '/' + id + '/stream');
    source.onmessage = (event) => {
      const data = JSON.parse(event.data);
      setOrder(data);
      setError('');
      if (data.status === 'completed' || data.status === 'cancelled') source.close();
    };
    source.onerror = () => setError(source.readyState === EventSource.CLOSED ? 'Tracking unavailable' : 'Reconnecting…');
    return () => source.close();
  }, [id, slug]);
  return (
    <p role="status" className="flex items-center justify-between gap-2 text-sm font-semibold">
      <span>#{token} · {error || (order ? labels[order.status] : 'Connecting…')}</span>
      {order && <span>{formatRs(order.total)}</span>}
    </p>
  );
}
