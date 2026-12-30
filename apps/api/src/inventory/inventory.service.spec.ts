import { lagosToday } from '../common/dates.js';
import { InventoryService } from './inventory.service.js';

function makeInventory() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    productionRun: {
      create: vi.fn().mockResolvedValue({ id: 'run-1' }),
      findUnique: vi.fn().mockResolvedValue({ id: 'run-1', runDate: new Date(`${lagosToday()}T00:00:00Z`) }),
    },
    productionRunOutput: {
      createMany: vi.fn().mockResolvedValue({ count: 2 }),
      upsert: vi.fn().mockResolvedValue({}),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    productionRunBatch: {
      create: vi.fn().mockImplementation(({ data }: { data: { batchNo: number } }) => Promise.resolve({ id: `batch-${data.batchNo}` })),
      aggregate: vi.fn().mockResolvedValue({ _max: { batchNo: 1 } }),
    },
    productionRunBatchItem: {
      createMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    breadStockMovement: {
      createMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    rawMaterialMovement: {
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    distributorBreadMovement: {
      groupBy: vi.fn().mockResolvedValue([]),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({}),
    },
  };
  const prisma = {
    product: {
      findMany: vi.fn().mockImplementation(({ where }: { where?: { id?: { in?: string[] } } }) => {
        const ids = where?.id?.in ?? ['p-sliced', 'p-unsliced'];
        return Promise.resolve(ids.map((id) => ({ id, name: id === 'p-sliced' ? 'Sliced bread' : 'Unsliced bread', isActive: true })));
      }),
    },
    distributor: {
      findUnique: vi.fn().mockResolvedValue({ id: 'dist-1', isActive: true, user: { fullName: 'Bola Rider', isActive: true } }),
    },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const audit = { log: vi.fn().mockResolvedValue(undefined) };
  return { service: new InventoryService(prisma as never, audit as never), prisma, tx };
}

describe('InventoryService batches', () => {
  it('sums multiple batches into run outputs and records each batch', async () => {
    const { service, tx } = makeInventory();
    const res = await service.recordRun('u-1', {
      run_type: 'morning',
      batches: [
        { items: [{ product_id: 'p-sliced', quantity: 40 }, { product_id: 'p-unsliced', quantity: 20 }], note: 'Oven 1' },
        { items: [{ product_id: 'p-sliced', quantity: 35 }, { product_id: 'p-unsliced', quantity: 15 }] },
      ],
    });

    expect(res.batches_count).toBe(2);
    expect(tx.productionRunOutput.createMany).toHaveBeenCalledWith({
      data: [
        { runId: 'run-1', productId: 'p-sliced', quantity: 75 },
        { runId: 'run-1', productId: 'p-unsliced', quantity: 35 },
      ],
    });
    expect(tx.productionRunBatch.create).toHaveBeenNthCalledWith(1, {
      data: { runId: 'run-1', batchNo: 1, note: 'Oven 1', recordedById: 'u-1' },
    });
    expect(tx.productionRunBatch.create).toHaveBeenNthCalledWith(2, {
      data: { runId: 'run-1', batchNo: 2, note: null, recordedById: 'u-1' },
    });
    expect(tx.breadStockMovement.createMany).toHaveBeenCalledTimes(2);
  });

  it('rejects duplicate products within the same batch', async () => {
    const { service } = makeInventory();
    await expect(service.recordRun('u-1', {
      run_type: 'morning',
      batches: [{ items: [{ product_id: 'p-sliced', quantity: 10 }, { product_id: 'p-sliced', quantity: 5 }] }],
    })).rejects.toMatchObject({ status: 400, code: 'duplicate_product' });
  });

  it('appends an extra batch to today run and increments totals', async () => {
    const { service, tx } = makeInventory();
    const res = await service.addRunBatch('u-1', 'run-1', {
      items: [{ product_id: 'p-sliced', quantity: 30 }],
      note: 'Late batch',
    });

    expect(res).toEqual({ id: 'batch-2', run_id: 'run-1', batch_no: 2, total: 30 });
    expect(tx.productionRunOutput.upsert).toHaveBeenCalledWith({
      where: { runId_productId: { runId: 'run-1', productId: 'p-sliced' } },
      update: { quantity: { increment: 30 } },
      create: { runId: 'run-1', productId: 'p-sliced', quantity: 30 },
    });
    expect(tx.breadStockMovement.createMany).toHaveBeenCalledWith({
      data: [{ productId: 'p-sliced', movementType: 'produced', quantity: 30, runId: 'run-1', recordedById: 'u-1' }],
    });
  });

  it('refuses adding an extra batch to a past run', async () => {
    const { service, tx } = makeInventory();
    tx.productionRun.findUnique.mockResolvedValue({ id: 'run-old', runDate: new Date('2025-01-01T00:00:00Z') });

    await expect(service.addRunBatch('u-1', 'run-old', {
      items: [{ product_id: 'p-sliced', quantity: 10 }],
    })).rejects.toMatchObject({ status: 409, code: 'run_closed' });
  });
});

describe('InventoryService distributor dispatch', () => {
  it('allows dispatching over recorded production and returns a warning', async () => {
    const { service, tx } = makeInventory();
    tx.productionRunOutput.groupBy.mockResolvedValue([{ productId: 'p-sliced', _sum: { quantity: 100 } }]);
    tx.distributorBreadMovement.groupBy.mockResolvedValue([
      { productId: 'p-sliced', movementType: 'dispatched', _sum: { quantity: 120 } },
    ]);

    const res = await service.recordDispatch('u-sales', {
      distributor_id: 'dist-1',
      movement_type: 'dispatched',
      items: [{ product_id: 'p-sliced', quantity: 120 }],
      note: 'Morning trip',
    });

    expect(tx.distributorBreadMovement.createMany).toHaveBeenCalledTimes(1);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain('20 over');
  });

  it('blocks returning more loaves than currently out with the distributor', async () => {
    const { service, tx } = makeInventory();
    tx.distributorBreadMovement.groupBy.mockResolvedValue([
      { productId: 'p-sliced', movementType: 'dispatched', _sum: { quantity: 50 } },
      { productId: 'p-sliced', movementType: 'returned', _sum: { quantity: 40 } },
    ]);

    await expect(service.recordDispatch('u-sales', {
      distributor_id: 'dist-1',
      movement_type: 'returned',
      items: [{ product_id: 'p-sliced', quantity: 15 }],
    })).rejects.toMatchObject({ status: 409, code: 'return_exceeds_dispatched' });
    expect(tx.distributorBreadMovement.createMany).not.toHaveBeenCalled();
  });

  it('records a valid return and writes an audit log', async () => {
    const { service, tx } = makeInventory();
    tx.distributorBreadMovement.groupBy.mockResolvedValue([
      { productId: 'p-sliced', movementType: 'dispatched', _sum: { quantity: 50 } },
      { productId: 'p-sliced', movementType: 'returned', _sum: { quantity: 10 } },
    ]);

    const res = await service.recordDispatch('u-sales', {
      distributor_id: 'dist-1',
      movement_type: 'returned',
      items: [{ product_id: 'p-sliced', quantity: 15 }],
    });

    expect(res.warnings).toEqual([]);
    expect(tx.distributorBreadMovement.createMany).toHaveBeenCalledTimes(1);
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'distributor.bread_returned', entityId: 'dist-1' }),
    });
  });
});
