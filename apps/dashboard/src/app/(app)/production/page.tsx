'use client';
import { useMemo, useState } from 'react';
import { api, errorText } from '@/lib/api';
import { formatDate, formatNumber, lagosToday, shiftDate, titleCase } from '@/lib/format';
import { useQuery } from '@/lib/use-query';
import { useSession } from '@/lib/session';
import { downloadCsv } from '@/lib/export';
import { Icon } from '@/components/icons';
import { Badge, Button, Card, DateField, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Pager, Select, Skeleton, StatCard, Table, Td, useToast } from '@/components/ui';

interface Product { id: string; code: string; name: string }
interface Material { id: string; name: string; unit: string; in_stock: number; is_active: boolean }
interface RunBatch {
  id: string;
  batch_no: number;
  note: string | null;
  recorded_by: string;
  recorded_at: string;
  total: number;
  items: { product_id: string; name: string; quantity: number }[];
}
interface Run {
  id: string; run_date: string; run_type: 'morning' | 'night'; note: string | null; recorded_by: string;
  outputs: { product_id: string; name: string; quantity: number }[];
  batches?: RunBatch[];
  materials_used: { raw_material_id: string; name: string; unit: string; quantity: number }[];
}
interface BreadRow {
  product_id: string; name: string; produced: number; delivered: number; returned: number; leftover_to_sales: number;
  dispatched?: number; distributor_returned?: number; net_dispatched?: number; remaining?: number;
}
interface Bread { date: string; data: BreadRow[] }
interface Summary { bread_needed: { product_id: string; name: string; quantity: number }[] }
interface DraftBatch { id: number; items: Record<string, string>; note: string }

const PAGE = 8;
const clockTime = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' });

export default function ProductionPage() {
  const { user } = useSession();
  const canRecord = !!user?.roles.some((r) => r === 'production' || r === 'ceo');
  const canLeftover = !!user?.roles.some((r) => r === 'production' || r === 'ceo' || r === 'sales');
  const [date, setDate] = useState(lagosToday());
  const [recording, setRecording] = useState<'morning' | 'night' | null>(null);
  const [addingBatch, setAddingBatch] = useState<Run | null>(null);
  const [leftover, setLeftover] = useState(false);
  const [page, setPage] = useState(1);

  const runs = useQuery<{ data: Run[] }>(`staff/production/runs?from=${shiftDate(date, -6)}&to=${date}`);
  const bread = useQuery<Bread>(`staff/inventory/bread?date=${date}`);
  const summary = useQuery<Summary>(`staff/orders/summary?date=${date}`);
  const products = useQuery<{ data: Product[] }>('products');

  const today = runs.data?.data.filter((r) => r.run_date === date) ?? [];
  const has = (t: 'morning' | 'night') => today.find((r) => r.run_type === t);
  const refresh = () => { void runs.reload(); void bread.reload(); };
  const changeDate = (v: string) => { if (v) { setDate(v); setPage(1); } };

  const needed = summary.data?.bread_needed ?? [];
  const neededTotal = needed.reduce((n, b) => n + b.quantity, 0);
  const rows = bread.data?.data ?? [];
  const sum = (k: 'produced' | 'delivered' | 'returned' | 'leftover_to_sales' | 'dispatched' | 'distributor_returned' | 'remaining') =>
    rows.reduce((n, b) => n + (b[k] ?? 0), 0);
  const produced = sum('produced');
  const gap = neededTotal - produced;
  const allRuns = runs.data?.data ?? [];
  const pages = Math.max(1, Math.ceil(allRuns.length / PAGE));
  const view = allRuns.slice((page - 1) * PAGE, page * PAGE);

  return (
    <>
      <PageHeader title="Production" subtitle="Plan the bake, record every batch, and watch the bread go out."
        actions={<>
          {canLeftover && <Button variant="secondary" onClick={() => setLeftover(true)}><Icon name="bread" size={16} />Record leftover to sales</Button>}
          <Button variant="secondary" disabled={allRuns.length === 0} onClick={() => downloadCsv(`production-${date}.csv`, ['Date', 'Run', 'Batches', 'Bread made', 'Raw materials used', 'Recorded by'], allRuns.map((r) => [r.run_date, r.run_type, r.batches?.length ?? 1, r.outputs.map((o) => `${o.name} ${o.quantity}`).join('; '), r.materials_used.map((m) => `${m.name} ${m.quantity} ${m.unit}`).join('; '), r.recorded_by]))}><Icon name="download" size={16} />Export CSV</Button>
        </>} />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {!bread.data || !summary.data ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-36" />) : (
          <>
            <StatCard label="Bread needed" value={formatNumber(neededTotal)} hint="Loaves on paid orders" />
            <StatCard label="Bread made" value={formatNumber(produced)} hint={neededTotal === 0 ? 'No paid orders yet' : gap > 0 ? `${formatNumber(gap)} still to bake` : 'Covers all paid orders'} />
            <StatCard label="Given to distributors" value={formatNumber(sum('dispatched'))} hint={`${formatNumber(sum('distributor_returned'))} returned by distributors`} />
            <StatCard label="Remaining" value={formatNumber(sum('remaining'))} hint={`${formatNumber(sum('delivered'))} delivered · ${formatNumber(sum('leftover_to_sales'))} leftover`} />
          </>
        )}
      </div>

      <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.4fr)_auto]">
        <DateField value={date} max={lagosToday()} onChange={changeDate} label="Production date" />
        <button onClick={() => changeDate(lagosToday())} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-line bg-white px-5 text-sm font-semibold hover:bg-cream-2"><Icon name="reset" size={16} />Reset</button>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-5">
          <Card className="p-5">
            <h2 className="text-lg font-bold">Bread movement</h2>
            <p className="mb-4 text-xs text-muted">{formatDate(date)} · Made, dispatched to distributors, returned, and remaining</p>
            {bread.error ? <ErrorNote message={bread.error} onRetry={bread.reload} /> : !bread.data ? <Skeleton className="h-24" /> : rows.length === 0 ? <EmptyState title="No bread products" /> : (
              <div className="overflow-hidden rounded-xl">
                <Table head={['Bread', 'Needed', 'Made', 'Dispatched', 'Dist. returned', 'Remaining', 'App delivered']}>
                  {rows.map((b) => {
                    const need = needed.find((n) => n.product_id === b.product_id)?.quantity ?? 0;
                    const rem = b.remaining ?? b.produced;
                    return (
                      <tr key={b.product_id}>
                        <Td className="font-semibold">{b.name}</Td>
                        <Td className="tnum">{formatNumber(need)}</Td>
                        <Td className="tnum">{formatNumber(b.produced)}{need > b.produced && <span className="ml-2 text-xs font-semibold text-warn">-{formatNumber(need - b.produced)}</span>}</Td>
                        <Td className="tnum">{formatNumber(b.dispatched ?? 0)}</Td>
                        <Td className="tnum">{formatNumber(b.distributor_returned ?? 0)}</Td>
                        <Td className={`tnum font-semibold ${rem < 0 ? 'text-bad' : ''}`}>{formatNumber(rem)}</Td>
                        <Td className="tnum">{formatNumber(b.delivered)}</Td>
                      </tr>
                    );
                  })}
                </Table>
              </div>
            )}
          </Card>

          <div>
            <Card className="p-5">
              <h2 className="text-lg font-bold">Production runs</h2>
              <p className="mb-4 text-xs text-muted">The 7 days up to {formatDate(date)}</p>
              {runs.error ? <ErrorNote message={runs.error} onRetry={runs.reload} /> : !runs.data ? <Skeleton className="h-24" />
                : allRuns.length === 0 ? <EmptyState title="No runs recorded" text="Runs appear here after the production team records them." /> : (
                  <div className="overflow-hidden rounded-xl">
                    <Table head={['Date', 'Run', 'Batches', 'Bread made', 'Raw materials used', 'By']}>
                      {view.map((r) => (
                        <tr key={r.id}>
                          <Td className="whitespace-nowrap font-semibold">{formatDate(r.run_date)}</Td>
                          <Td><Badge tone={r.run_type === 'morning' ? 'orange' : 'brand'}>{titleCase(r.run_type)}</Badge></Td>
                          <Td className="tnum">{r.batches?.length ? `${r.batches.length} ${r.batches.length === 1 ? 'batch' : 'batches'}` : '—'}</Td>
                          <Td>{r.outputs.map((o) => `${o.name} ${formatNumber(o.quantity)}`).join(', ')}</Td>
                          <Td className="text-muted">{r.materials_used.length ? r.materials_used.map((m) => `${m.name} ${m.quantity} ${m.unit}`).join(', ') : '—'}</Td>
                          <Td>{r.recorded_by}</Td>
                        </tr>
                      ))}
                    </Table>
                  </div>
                )}
            </Card>
            <Pager page={page} pages={pages} total={allRuns.length} size={PAGE} onPage={setPage} noun="runs" />
          </div>
        </div>

        <div className="space-y-5 xl:sticky xl:top-24">
          {(['morning', 'night'] as const).map((t) => {
            const run = has(t);
            const total = run?.outputs.reduce((n, o) => n + o.quantity, 0) ?? 0;
            const batches = run?.batches ?? [];
            return (
              <Card key={t} className="p-5">
                <div className="flex items-start justify-between gap-3">
                  <div><h2 className="text-lg leading-tight font-bold">{titleCase(t)} run</h2><p className="text-xs text-muted">{formatDate(date)}</p></div>
                  {run ? <Badge tone="ok">{batches.length > 0 ? `${batches.length} ${batches.length === 1 ? 'batch' : 'batches'}` : 'Recorded'}</Badge> : <Badge tone="warn">Not recorded</Badge>}
                </div>
                {!runs.data ? <Skeleton className="mt-4 h-16" /> : run ? (
                  <div className="mt-4 space-y-3">
                    <ul className="space-y-2 text-sm">{run.outputs.map((o) => <li key={o.product_id} className="flex justify-between"><span>{o.name}</span><b className="tnum">{formatNumber(o.quantity)}</b></li>)}</ul>
                    <div className="flex justify-between border-t border-line pt-3 text-sm"><span className="text-muted">Total made</span><b className="tnum">{formatNumber(total)} loaves</b></div>
                    {batches.length > 0 && (
                      <div className="space-y-2 rounded-xl bg-cream/70 p-3">
                        <p className="text-[11px] font-semibold tracking-wide text-muted uppercase">Batches</p>
                        {batches.map((b) => (
                          <div key={b.id} className="text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold">Batch {b.batch_no} · <span className="font-normal text-muted">{clockTime(b.recorded_at)}</span></span>
                              <b className="tnum">{formatNumber(b.total)}</b>
                            </div>
                            <p className="text-muted">{b.items.map((i) => `${i.name} ${formatNumber(i.quantity)}`).join(', ')}{b.note ? ` · ${b.note}` : ''}</p>
                          </div>
                        ))}
                      </div>
                    )}
                    <p className="text-xs text-muted">Recorded by {run.recorded_by}{run.note ? ` · ${run.note}` : ''}</p>
                    {canRecord && date === lagosToday() && (
                      <Button variant="secondary" className="w-full" onClick={() => setAddingBatch(run)}><Icon name="plus" size={16} />Add batch</Button>
                    )}
                  </div>
                ) : canRecord && date === lagosToday() ? (
                  <div className="mt-4"><p className="mb-3 text-sm text-muted">Nothing recorded yet. Add each batch baked in this run.</p><Button className="w-full bg-side-2 hover:bg-side" onClick={() => setRecording(t)}><Icon name="plus" size={16} />Record {t} run</Button></div>
                ) : <p className="mt-4 text-sm text-muted">Nothing recorded.</p>}
              </Card>
            );
          })}
        </div>
      </div>

      <RunModal key={recording ?? 'closed'} type={recording} products={products.data?.data ?? []} onClose={() => setRecording(null)} onDone={() => { setRecording(null); refresh(); }} />
      <AddBatchModal key={addingBatch ? `${addingBatch.id}:${addingBatch.batches?.length ?? 0}` : 'closed'} run={addingBatch} products={products.data?.data ?? []} onClose={() => setAddingBatch(null)} onDone={() => { setAddingBatch(null); refresh(); }} />
      <LeftoverModal key={leftover ? 'open' : 'closed'} open={leftover} products={products.data?.data ?? []} onClose={() => setLeftover(false)} onDone={() => { setLeftover(false); refresh(); }} />
    </>
  );
}

function RunModal({ type, products, onClose, onDone }: { type: 'morning' | 'night' | null; products: Product[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const materials = useQuery<{ data: Material[] }>(type ? 'staff/inventory/materials' : null);
  const [batches, setBatches] = useState<DraftBatch[]>([{ id: 1, items: {}, note: '' }]);
  const [nextId, setNextId] = useState(2);
  const [used, setUsed] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mats = useMemo(() => (materials.data?.data ?? []).filter((m) => m.is_active), [materials.data]);
  const totalsByProduct = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of products) map[p.id] = 0;
    for (const b of batches) {
      for (const [pid, v] of Object.entries(b.items)) {
        const n = Number(v);
        if (n > 0) map[pid] = (map[pid] ?? 0) + Math.round(n);
      }
    }
    return map;
  }, [batches, products]);
  const total = Object.values(totalsByProduct).reduce((a, b) => a + b, 0);

  const setBatchQty = (batchId: number, productId: string, val: string) =>
    setBatches((prev) => prev.map((b) => (b.id === batchId ? { ...b, items: { ...b.items, [productId]: val } } : b)));
  const setBatchNote = (batchId: number, val: string) =>
    setBatches((prev) => prev.map((b) => (b.id === batchId ? { ...b, note: val } : b)));
  const addBatch = () => {
    setBatches((prev) => [...prev, { id: nextId, items: {}, note: '' }]);
    setNextId((n) => n + 1);
  };
  const removeBatch = (batchId: number) => setBatches((prev) => prev.filter((b) => b.id !== batchId));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const payloadBatches = batches
        .map((b) => ({
          note: b.note.trim() || undefined,
          items: Object.entries(b.items)
            .filter(([, v]) => Number(v) > 0)
            .map(([product_id, v]) => ({ product_id, quantity: Math.round(Number(v)) })),
        }))
        .filter((b) => b.items.length > 0);
      await api('staff/production/runs', {
        body: {
          run_type: type,
          batches: payloadBatches,
          materials: Object.entries(used).filter(([, v]) => Number(v) > 0).map(([raw_material_id, v]) => ({ raw_material_id, quantity: Number(v) })),
          note: note.trim() || undefined,
        },
      });
      toast(`${titleCase(type ?? '')} run recorded (${payloadBatches.length} ${payloadBatches.length === 1 ? 'batch' : 'batches'})`);
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={!!type} onClose={onClose} title={`Record ${type ?? ''} run`} subtitle={`${formatDate(lagosToday())} · Add each batch baked — totals add up automatically`} wide>
      <form onSubmit={submit} className="space-y-6">
        {error && <ErrorNote message={error} />}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">Production batches</h3>
            <Button type="button" variant="secondary" onClick={addBatch}><Icon name="plus" size={14} />Add batch</Button>
          </div>
          {products.length === 0 ? <Skeleton className="h-16" /> : (
            <div className="space-y-3">
              {batches.map((b, idx) => {
                const batchTotal = Object.values(b.items).reduce((n, v) => n + (Number(v) > 0 ? Math.round(Number(v)) : 0), 0);
                return (
                  <div key={b.id} className="rounded-xl border border-line bg-cream/40 p-4">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <p className="text-sm font-bold">Batch {idx + 1} <span className="ml-2 font-normal text-muted tnum">({formatNumber(batchTotal)} loaves)</span></p>
                      {batches.length > 1 && (
                        <button type="button" onClick={() => removeBatch(b.id)} aria-label={`Remove batch ${idx + 1}`} className="rounded-lg p-1 text-muted hover:bg-cream-2 hover:text-bad"><Icon name="close" size={16} /></button>
                      )}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {products.map((p) => (
                        <Field key={p.id} label={p.name}>
                          <Input type="number" min={0} inputMode="numeric" value={b.items[p.id] ?? ''} onChange={(e) => setBatchQty(b.id, p.id, e.target.value)} placeholder="0" className="tnum" />
                        </Field>
                      ))}
                    </div>
                    <div className="mt-3">
                      <Input value={b.note} onChange={(e) => setBatchNote(b.id, e.target.value)} maxLength={200} placeholder="Optional batch note (e.g. Oven 1, 6:00 AM)" aria-label={`Batch ${idx + 1} note`} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <div className="flex flex-wrap gap-4 rounded-xl bg-cream-2 px-4 py-3 text-sm">
            {products.map((p) => (
              <span key={p.id} className="text-muted">{p.name}: <b className="text-navy tnum">{formatNumber(totalsByProduct[p.id] ?? 0)}</b></span>
            ))}
          </div>
        </section>

        <section>
          <h3 className="mb-3 text-xs font-semibold tracking-wide text-muted uppercase">Raw materials used <span className="font-normal normal-case">(optional)</span></h3>
          {!materials.data ? <Skeleton className="h-16" /> : mats.length === 0 ? <p className="rounded-xl bg-cream/70 px-4 py-3 text-sm text-muted">No raw materials set up yet.</p> : (
            <ul className="divide-y divide-line/70 rounded-xl border border-line">
              {mats.map((m) => {
                const v = Number(used[m.id]) || 0;
                return (
                  <li key={m.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div><p className="font-semibold">{m.name}</p><p className={`text-xs ${v > m.in_stock ? 'font-semibold text-bad' : 'text-muted'}`}>{v > m.in_stock ? `More than the ${m.in_stock} ${m.unit} in stock` : `In stock: ${m.in_stock} ${m.unit}`}</p></div>
                    <div className="flex items-center gap-2"><Input type="number" min={0} step="any" inputMode="decimal" value={used[m.id] ?? ''} onChange={(e) => setUsed({ ...used, [m.id]: e.target.value })} placeholder="0" aria-label={`${m.name} used`} className="w-28 text-right tnum" /><span className="w-10 text-sm text-muted">{m.unit}</span></div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <Field label="Run note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Anything the team should know about this run" /></Field>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <div><p className="text-xs text-muted">Total made across {batches.length} {batches.length === 1 ? 'batch' : 'batches'}</p><p className="text-2xl font-bold tnum">{formatNumber(total)} <span className="text-sm font-medium text-muted">loaves</span></p></div>
          <div className="flex items-center gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={busy} disabled={total === 0}>Save run</Button></div>
        </div>
        <p className="-mt-2 text-xs text-muted">Saved batches cannot be deleted, but you can add more batches to today’s run anytime.</p>
      </form>
    </Modal>
  );
}

function AddBatchModal({ run, products, onClose, onDone }: { run: Run | null; products: Product[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [items, setItems] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nextBatchNo = (run?.batches?.length ?? 0) + 1;
  const total = Object.values(items).reduce((n, v) => n + (Number(v) > 0 ? Math.round(Number(v)) : 0), 0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!run) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ batch_no: number }>(`staff/production/runs/${run.id}/batches`, {
        body: {
          items: Object.entries(items).filter(([, v]) => Number(v) > 0).map(([product_id, v]) => ({ product_id, quantity: Math.round(Number(v)) })),
          note: note.trim() || undefined,
        },
      });
      toast(`Batch ${res.batch_no} added to ${run.run_type} run`);
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={!!run} onClose={onClose} title={`Add batch ${nextBatchNo} · ${titleCase(run?.run_type ?? '')} run`} subtitle="Added automatically to the run totals and today’s bread count.">
      <form onSubmit={submit} className="space-y-4">
        {error && <ErrorNote message={error} />}
        <div className="grid gap-3 sm:grid-cols-2">
          {products.map((p) => (
            <Field key={p.id} label={p.name}>
              <Input type="number" min={0} inputMode="numeric" value={items[p.id] ?? ''} onChange={(e) => setItems({ ...items, [p.id]: e.target.value })} placeholder="0" className="tnum" />
            </Field>
          ))}
        </div>
        <Field label="Batch note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="e.g. Oven 2, late batch" /></Field>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <p className="text-sm text-muted">Batch total: <b className="text-navy tnum">{formatNumber(total)} loaves</b></p>
          <div className="flex gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={busy} disabled={total === 0}>Add batch</Button></div>
        </div>
      </form>
    </Modal>
  );
}

function LeftoverModal({ open, products, onClose, onDone }: { open: boolean; products: Product[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [productId, setProductId] = useState(products[0]?.id ?? '');
  const [qty, setQty] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('staff/inventory/bread/leftover', { body: { product_id: productId || products[0]?.id, quantity: Math.round(Number(qty)) } });
      toast('Leftover recorded');
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Leftover bread to sales">
      <form onSubmit={submit} className="space-y-4">
        {error && <ErrorNote message={error} />}
        <Field label="Bread"><Select value={productId || products[0]?.id || ''} onChange={(e) => setProductId(e.target.value)}>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
        <Field label="How many loaves"><Input type="number" min={1} inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} required /></Field>
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={busy} disabled={!(productId || products[0]?.id) || !(Number(qty) > 0)}>Save</Button></div>
      </form>
    </Modal>
  );
}
