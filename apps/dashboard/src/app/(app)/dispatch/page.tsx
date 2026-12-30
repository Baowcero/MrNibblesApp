'use client';
import { useState } from 'react';
import { api, errorText } from '@/lib/api';
import { formatDate, formatNumber, lagosToday } from '@/lib/format';
import { useQuery } from '@/lib/use-query';
import { useSession } from '@/lib/session';
import { downloadCsv } from '@/lib/export';
import { Icon } from '@/components/icons';
import { Badge, Button, Card, DateField, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Pager, Select, Skeleton, StatCard, Table, Td, useToast } from '@/components/ui';

interface ProductSummary {
  product_id: string;
  name: string;
  produced: number;
  dispatched: number;
  returned: number;
  net_dispatched: number;
  remaining: number;
}
interface DistributorProduct {
  product_id: string;
  name: string;
  dispatched: number;
  returned: number;
  net_out: number;
  order_delivered: number;
}
interface DistributorRow {
  id: string;
  full_name: string;
  phone: string;
  is_active: boolean;
  by_product: DistributorProduct[];
  total_dispatched: number;
  total_returned: number;
  total_net_out: number;
  total_order_delivered: number;
}
interface MovementRow {
  id: string;
  movement_type: 'dispatched' | 'returned';
  distributor_id: string;
  distributor_name: string;
  product_id: string;
  product_name: string;
  quantity: number;
  note: string | null;
  recorded_by: string;
  created_at: string;
}
interface DispatchData {
  date: string;
  products: ProductSummary[];
  totals: { produced: number; dispatched: number; returned: number; net_dispatched: number; remaining: number };
  distributors: DistributorRow[];
  movements: MovementRow[];
}

const PAGE = 10;
const clockTime = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' });

export default function DispatchPage() {
  const { user } = useSession();
  const canEdit = !!user?.roles.some((r) => r === 'sales' || r === 'ceo');
  const [date, setDate] = useState(lagosToday());
  const [modal, setModal] = useState<{ type: 'dispatched' | 'returned'; distributorId?: string } | null>(null);
  const [page, setPage] = useState(1);

  const q = useQuery<DispatchData>(`staff/inventory/dispatch?date=${date}`);
  const data = q.data;
  const changeDate = (v: string) => { if (v) { setDate(v); setPage(1); } };

  const movements = data?.movements ?? [];
  const pages = Math.max(1, Math.ceil(movements.length / PAGE));
  const view = movements.slice((page - 1) * PAGE, page * PAGE);
  const overAllocated = (data?.products ?? []).filter((p) => p.remaining < 0);

  return (
    <>
      <PageHeader
        title="Dispatch"
        subtitle="Assign loaves to each distributor, log returns, and monitor remaining bread made."
        actions={
          <>
            {canEdit && (
              <>
                <Button variant="secondary" onClick={() => setModal({ type: 'returned' })} disabled={!data?.distributors.length}>
                  <Icon name="reset" size={16} />Record return
                </Button>
                <Button onClick={() => setModal({ type: 'dispatched' })} disabled={!data?.distributors.some((d) => d.is_active)}>
                  <Icon name="plus" size={16} />Assign bread
                </Button>
              </>
            )}
            <Button
              variant="secondary"
              disabled={movements.length === 0}
              onClick={() =>
                downloadCsv(
                  `dispatch-${date}.csv`,
                  ['Date', 'Time', 'Type', 'Distributor', 'Bread', 'Quantity', 'Note', 'Recorded by'],
                  movements.map((m) => [date, clockTime(m.created_at), m.movement_type, m.distributor_name, m.product_name, m.quantity, m.note, m.recorded_by]),
                )
              }
            >
              <Icon name="download" size={16} />Export CSV
            </Button>
          </>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {!data ? (
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-36" />)
        ) : (
          <>
            <StatCard label="Bread made" value={formatNumber(data.totals.produced)} hint={`Total baked on ${formatDate(date)}`} />
            <StatCard
              label="Given to distributors"
              value={formatNumber(data.totals.dispatched)}
              hint={data.totals.produced ? `${Math.round((data.totals.dispatched / data.totals.produced) * 100)}% of bread made` : 'No production recorded yet'}
            />
            <StatCard
              label="Returned"
              value={formatNumber(data.totals.returned)}
              hint={`Net out: ${formatNumber(data.totals.net_dispatched)} loaves`}
            />
            <StatCard
              label="Remaining at bakery"
              value={formatNumber(data.totals.remaining)}
              hint={data.totals.remaining < 0 ? `${formatNumber(Math.abs(data.totals.remaining))} over recorded production` : 'Made − given + returned'}
            />
          </>
        )}
      </div>

      <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.4fr)_auto]">
        <DateField value={date} max={lagosToday()} onChange={changeDate} label="Dispatch date" />
        <button onClick={() => changeDate(lagosToday())} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-line bg-white px-5 text-sm font-semibold hover:bg-cream-2">
          <Icon name="reset" size={16} />Reset
        </button>
      </div>

      {q.error && <div className="mb-4"><ErrorNote message={q.error} onRetry={q.reload} /></div>}

      {overAllocated.length > 0 && (
        <div className="mb-5 rounded-2xl border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-warn">
          <b>Heads up:</b> More bread has been given out than recorded as made today —{' '}
          {overAllocated.map((p) => `${p.name} (${formatNumber(Math.abs(p.remaining))} over)`).join(', ')}.
        </div>
      )}

      <div className="space-y-5">
        <Card className="p-5">
          <h2 className="text-lg font-bold">Bakery balance</h2>
          <p className="mb-4 text-xs text-muted">{formatDate(date)} · Every loaf given out deducts from bread made; returns add back automatically</p>
          {!data ? (
            <Skeleton className="h-24" />
          ) : data.products.length === 0 ? (
            <EmptyState title="No bread products" />
          ) : (
            <div className="overflow-hidden rounded-xl">
              <Table head={['Bread', 'Made', 'Given out', 'Returned', 'Net out', 'Remaining']}>
                {data.products.map((p) => (
                  <tr key={p.product_id}>
                    <Td className="font-semibold">{p.name}</Td>
                    <Td className="tnum">{formatNumber(p.produced)}</Td>
                    <Td className="tnum">{formatNumber(p.dispatched)}</Td>
                    <Td className="tnum">{formatNumber(p.returned)}</Td>
                    <Td className="tnum">{formatNumber(p.net_dispatched)}</Td>
                    <Td className={`tnum font-bold ${p.remaining < 0 ? 'text-bad' : 'text-ok'}`}>
                      {formatNumber(p.remaining)}
                    </Td>
                  </tr>
                ))}
              </Table>
            </div>
          )}
        </Card>

        <section>
          <h2 className="mb-3 text-lg font-bold">Distributors</h2>
          {!data ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <Skeleton className="h-48" />
              <Skeleton className="h-48" />
            </div>
          ) : data.distributors.length === 0 ? (
            <Card className="p-5"><EmptyState title="No distributors yet" text="Add distributors from the Team page to start assigning bread." /></Card>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {data.distributors.map((d) => {
                const diff = d.total_net_out - d.total_order_delivered;
                return (
                  <Card key={d.id} className="p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-lg font-bold">{d.full_name}</h3>
                          {!d.is_active && <Badge tone="neutral">Inactive</Badge>}
                        </div>
                        <p className="text-xs text-muted">{d.phone}</p>
                      </div>
                      <div className="flex gap-2">
                        {canEdit && d.is_active && (
                          <Button onClick={() => setModal({ type: 'dispatched', distributorId: d.id })}>
                            <Icon name="plus" size={14} />Give bread
                          </Button>
                        )}
                        {canEdit && d.total_net_out > 0 && (
                          <Button variant="secondary" onClick={() => setModal({ type: 'returned', distributorId: d.id })}>
                            Log return
                          </Button>
                        )}
                      </div>
                    </div>

                    <div className="mt-4 grid grid-cols-3 gap-3 rounded-xl bg-cream/70 p-3 text-center">
                      <div><p className="text-xs text-muted">Given</p><p className="text-lg font-bold tnum">{formatNumber(d.total_dispatched)}</p></div>
                      <div><p className="text-xs text-muted">Returned</p><p className="text-lg font-bold tnum">{formatNumber(d.total_returned)}</p></div>
                      <div><p className="text-xs text-muted">Net out</p><p className="text-lg font-bold tnum">{formatNumber(d.total_net_out)}</p></div>
                    </div>

                    <div className="mt-4 overflow-hidden rounded-xl">
                      <Table head={['Bread', 'Given', 'Returned', 'Net out', 'App delivered']}>
                        {d.by_product.map((p) => (
                          <tr key={p.product_id}>
                            <Td className="font-semibold">{p.name}</Td>
                            <Td className="tnum">{formatNumber(p.dispatched)}</Td>
                            <Td className="tnum">{formatNumber(p.returned)}</Td>
                            <Td className="tnum font-semibold">{formatNumber(p.net_out)}</Td>
                            <Td className="tnum text-muted">{formatNumber(p.order_delivered)}</Td>
                          </tr>
                        ))}
                      </Table>
                    </div>

                    <p className="mt-3 text-xs text-muted">
                      Confirmed app orders delivered: <b className="text-navy tnum">{formatNumber(d.total_order_delivered)}</b>
                      {d.total_net_out > 0 && diff !== 0 ? (
                        <span className="ml-2 font-semibold text-warn">
                          ({diff > 0 ? `${formatNumber(diff)} extra/unconfirmed` : `${formatNumber(Math.abs(diff))} more delivered than dispatched`})
                        </span>
                      ) : null}
                    </p>
                  </Card>
                );
              })}
            </div>
          )}
        </section>

        <div>
          <Card className="p-5">
            <h2 className="text-lg font-bold">Dispatch & return log</h2>
            <p className="mb-4 text-xs text-muted">All loaves issued and returned on {formatDate(date)}</p>
            {!data ? (
              <Skeleton className="h-24" />
            ) : movements.length === 0 ? (
              <EmptyState title="Nothing logged yet" text="Assigned bread and returns for this day appear here." />
            ) : (
              <div className="overflow-hidden rounded-xl">
                <Table head={['Time', 'Type', 'Distributor', 'Bread', 'Qty', 'Note', 'By']}>
                  {view.map((m) => (
                    <tr key={m.id}>
                      <Td className="whitespace-nowrap tnum">{clockTime(m.created_at)}</Td>
                      <Td><Badge tone={m.movement_type === 'dispatched' ? 'brand' : 'orange'}>{m.movement_type === 'dispatched' ? 'Given out' : 'Returned'}</Badge></Td>
                      <Td className="font-semibold">{m.distributor_name}</Td>
                      <Td>{m.product_name}</Td>
                      <Td className="tnum font-semibold">{formatNumber(m.quantity)}</Td>
                      <Td className="text-muted">{m.note ?? '—'}</Td>
                      <Td>{m.recorded_by}</Td>
                    </tr>
                  ))}
                </Table>
              </div>
            )}
          </Card>
          <Pager page={page} pages={pages} total={movements.length} size={PAGE} onPage={setPage} noun="entries" />
        </div>
      </div>

      {data && (
        <DispatchModal
          key={modal ? `${modal.type}:${modal.distributorId ?? 'pick'}:${date}` : 'closed'}
          open={!!modal}
          type={modal?.type ?? 'dispatched'}
          initialDistributorId={modal?.distributorId}
          date={date}
          data={data}
          onClose={() => setModal(null)}
          onDone={() => { setModal(null); void q.reload(); }}
        />
      )}
    </>
  );
}

function DispatchModal({
  open,
  type,
  initialDistributorId,
  date,
  data,
  onClose,
  onDone,
}: {
  open: boolean;
  type: 'dispatched' | 'returned';
  initialDistributorId?: string;
  date: string;
  data: DispatchData;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const options = type === 'dispatched' ? data.distributors.filter((d) => d.is_active) : data.distributors;
  const [distributorId, setDistributorId] = useState(initialDistributorId ?? options[0]?.id ?? '');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedDist = data.distributors.find((d) => d.id === distributorId);
  const total = Object.values(qty).reduce((n, v) => n + (Number(v) > 0 ? Math.round(Number(v)) : 0), 0);

  const overWarnings = type === 'dispatched'
    ? data.products
        .map((p) => {
          const add = Number(qty[p.product_id]) > 0 ? Math.round(Number(qty[p.product_id])) : 0;
          const after = p.remaining - add;
          return add > 0 && after < 0 ? `${p.name} will be ${formatNumber(Math.abs(after))} over recorded production` : null;
        })
        .filter((x): x is string => x !== null)
    : [];

  const returnTooHigh = type === 'returned' && selectedDist
    ? data.products.some((p) => {
        const val = Number(qty[p.product_id]) > 0 ? Math.round(Number(qty[p.product_id])) : 0;
        const max = selectedDist.by_product.find((bp) => bp.product_id === p.product_id)?.net_out ?? 0;
        return val > max;
      })
    : false;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!distributorId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ warnings?: string[] }>('staff/inventory/dispatch', {
        body: {
          date,
          distributor_id: distributorId,
          movement_type: type,
          items: Object.entries(qty).filter(([, v]) => Number(v) > 0).map(([product_id, v]) => ({ product_id, quantity: Math.round(Number(v)) })),
          note: note.trim() || undefined,
        },
      });
      if (res.warnings?.length) {
        toast(`Saved with warning: ${res.warnings[0]}`, 'bad');
      } else {
        toast(type === 'dispatched' ? `Assigned ${formatNumber(total)} loaves` : `Logged ${formatNumber(total)} returned loaves`);
      }
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={type === 'dispatched' ? 'Assign bread to distributor' : 'Record returned bread'}
      subtitle={`${formatDate(date)} · ${type === 'dispatched' ? 'Automatically deducted from total bread made' : 'Automatically added back to remaining bread'}`}
    >
      <form onSubmit={submit} className="space-y-4">
        {error && <ErrorNote message={error} />}
        <Field label="Distributor">
          <Select value={distributorId} onChange={(e) => setDistributorId(e.target.value)} required>
            {options.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
          </Select>
        </Field>

        <div className="divide-y divide-line/70 rounded-xl border border-line">
          {data.products.map((p) => {
            const distNet = selectedDist?.by_product.find((bp) => bp.product_id === p.product_id)?.net_out ?? 0;
            const entered = Number(qty[p.product_id]) > 0 ? Math.round(Number(qty[p.product_id])) : 0;
            const invalidReturn = type === 'returned' && entered > distNet;
            return (
              <div key={p.product_id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="font-semibold">{p.name}</p>
                  <p className={`text-xs ${invalidReturn ? 'font-semibold text-bad' : 'text-muted'}`}>
                    {type === 'dispatched'
                      ? `Remaining at bakery: ${formatNumber(p.remaining)}`
                      : `Currently out with ${selectedDist?.full_name ?? 'distributor'}: ${formatNumber(distNet)}`}
                  </p>
                </div>
                <Input
                  type="number"
                  min={0}
                  max={type === 'returned' ? distNet : undefined}
                  inputMode="numeric"
                  value={qty[p.product_id] ?? ''}
                  onChange={(e) => setQty({ ...qty, [p.product_id]: e.target.value })}
                  placeholder="0"
                  aria-label={`${p.name} quantity`}
                  className="w-28 text-right tnum"
                />
              </div>
            );
          })}
        </div>

        {overWarnings.length > 0 && (
          <div className="rounded-xl border border-warn/40 bg-warn-soft px-3 py-2 text-xs text-warn">
            <b>Warning:</b> {overWarnings.join(' · ')}. You can still save if production has not finished logging batches.
          </div>
        )}

        <Field label="Note (optional)">
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder={type === 'dispatched' ? 'e.g. Morning van trip' : 'e.g. Unsold loaves brought back'} />
        </Field>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <p className="text-sm text-muted">Total: <b className="text-navy tnum">{formatNumber(total)} loaves</b></p>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" busy={busy} disabled={!distributorId || total === 0 || returnTooHigh}>
              {type === 'dispatched' ? 'Assign bread' : 'Save return'}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
