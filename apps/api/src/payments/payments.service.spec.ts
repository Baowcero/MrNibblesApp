import { PaymentsService } from './payments.service.js';

function makePayments(opts: {
  fulfilment?: 'delivery' | 'pickup';
  lastDelivery?: {
    orderId: string;
    assignedById: string;
    distributor: { id: string; userId: string; isActive: boolean; user: { fullName: string; isActive: boolean } };
  } | null;
}) {
  const order = {
    id: 'order-2',
    orderNo: 'MN-261229-BBBB',
    customerId: 'cust-1',
    fulfilment: opts.fulfilment ?? 'delivery',
    status: 'placed',
    subtotalKobo: 4_000_000n,
    paystackFeeKobo: 0n,
    totalKobo: 4_000_000n,
    savingsKobo: 0n,
  };
  const tx = {
    payment: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'pay-1', method: 'office_cash', status: 'pending', order }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    $queryRaw: vi.fn().mockResolvedValue([]),
    order: { update: vi.fn().mockResolvedValue({}) },
    orderStatusHistory: { create: vi.fn().mockResolvedValue({}) },
    customer: { findUnique: vi.fn().mockResolvedValue({ userId: 'cust-user-1', businessName: 'Mama T Bakery' }) },
    user: { findMany: vi.fn().mockResolvedValue([{ id: 'sales-1' }]) },
    notification: {
      create: vi.fn().mockResolvedValue({}),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    delivery: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(opts.lastDelivery ?? null),
      create: vi.fn().mockResolvedValue({}),
    },
    paymentLedger: { create: vi.fn().mockResolvedValue({}) },
    savingsLedger: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({}) },
    cashReceipt: { create: vi.fn().mockResolvedValue({}) },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  return { service: new PaymentsService(prisma as never, {} as never), tx };
}

describe('PaymentsService.markPaid auto-assignment', () => {
  const activeDist = {
    orderId: 'order-1',
    assignedById: 'staff-1',
    distributor: { id: 'dist-1', userId: 'dist-user-1', isActive: true, user: { fullName: 'Bola Rider', isActive: true } },
  };

  it('leaves a first-time delivery order as paid for manual assignment', async () => {
    const { service, tx } = makePayments({ lastDelivery: null });
    const res = await service.markPaid('pay-1', { receivedById: 'acc-1' });

    expect(res).toEqual({ alreadyPaid: false, status: 'paid' });
    expect(tx.delivery.create).not.toHaveBeenCalled();
    expect(tx.order.update).toHaveBeenCalledTimes(1);
    expect(tx.order.update).toHaveBeenCalledWith({ where: { id: 'order-2' }, data: { status: 'paid' } });
  });

  it('auto-assigns repeat delivery orders to the customer most recent active distributor', async () => {
    const { service, tx } = makePayments({ lastDelivery: activeDist });
    const res = await service.markPaid('pay-1', { reference: 'ref-1' });

    expect(res).toEqual({ alreadyPaid: false, status: 'assigned' });
    expect(tx.delivery.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { order: { customerId: 'cust-1' }, orderId: { not: 'order-2' } },
        orderBy: [{ assignedAt: 'desc' }, { order: { placedAt: 'desc' } }],
      }),
    );
    expect(tx.delivery.create).toHaveBeenCalledWith({
      data: { orderId: 'order-2', distributorId: 'dist-1', assignedById: 'staff-1' },
    });
    expect(tx.order.update).toHaveBeenNthCalledWith(1, { where: { id: 'order-2' }, data: { status: 'paid' } });
    expect(tx.order.update).toHaveBeenNthCalledWith(2, { where: { id: 'order-2' }, data: { status: 'assigned' } });
    expect(tx.orderStatusHistory.create).toHaveBeenNthCalledWith(2, {
      data: expect.objectContaining({ fromStatus: 'paid', toStatus: 'assigned', note: 'Auto-assigned to Bola Rider' }),
    });
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'order.auto_assign',
        entityType: 'order',
        entityId: 'order-2',
        after: { distributor_id: 'dist-1', customer_id: 'cust-1', based_on_order_id: 'order-1' },
      }),
    });
    expect(tx.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'dist-user-1', title: 'New delivery' }),
    });
  });

  it('leaves order as paid when the previous distributor is inactive', async () => {
    const { service, tx } = makePayments({
      lastDelivery: {
        ...activeDist,
        distributor: { ...activeDist.distributor, isActive: false },
      },
    });
    const res = await service.markPaid('pay-1', { reference: 'ref-2' });

    expect(res).toEqual({ alreadyPaid: false, status: 'paid' });
    expect(tx.delivery.create).not.toHaveBeenCalled();
  });

  it('leaves order as paid when the previous distributor user account is disabled', async () => {
    const { service, tx } = makePayments({
      lastDelivery: {
        ...activeDist,
        distributor: { ...activeDist.distributor, user: { fullName: 'Bola Rider', isActive: false } },
      },
    });
    const res = await service.markPaid('pay-1', { reference: 'ref-3' });

    expect(res).toEqual({ alreadyPaid: false, status: 'paid' });
    expect(tx.delivery.create).not.toHaveBeenCalled();
  });

  it('never auto-assigns pickup orders even when the customer has previous deliveries', async () => {
    const { service, tx } = makePayments({ fulfilment: 'pickup', lastDelivery: activeDist });
    const res = await service.markPaid('pay-1', { receivedById: 'acc-1' });

    expect(res).toEqual({ alreadyPaid: false, status: 'paid' });
    expect(tx.delivery.findFirst).not.toHaveBeenCalled();
    expect(tx.delivery.create).not.toHaveBeenCalled();
  });
});
