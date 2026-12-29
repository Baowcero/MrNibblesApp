import { AppError } from '../common/app-error.js';
import { StaffCustomersService } from './customers.service.js';

function makeService(customer: { id: string; businessName: string; userId: string | null } | null, duplicate: { id: string }[] = []) {
  const prisma = {
    customer: {
      findUnique: vi.fn().mockResolvedValue(customer),
      update: vi.fn().mockResolvedValue({}),
    },
    notification: {
      create: vi.fn().mockResolvedValue({}),
    },
    $queryRaw: vi.fn().mockResolvedValue(duplicate),
  };
  const audit = { log: vi.fn().mockResolvedValue(undefined) };
  return { service: new StaffCustomersService(prisma as never, audit as never), prisma, audit };
}

describe('StaffCustomersService.update', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const actorId = '22222222-2222-4222-8222-222222222222';

  it('rejects names shorter than 2 characters after trimming', async () => {
    const { service, prisma } = makeService({ id, businessName: 'Old Name', userId: null });
    await expect(service.update(id, actorId, '  a  ')).rejects.toMatchObject({ status: 400, code: 'invalid_business_name' });
    expect(prisma.customer.findUnique).not.toHaveBeenCalled();
  });

  it('returns 404 when customer does not exist', async () => {
    const { service } = makeService(null);
    await expect(service.update(id, actorId, 'New Name')).rejects.toMatchObject({ status: 404, code: 'customer_not_found' });
  });

  it('does nothing when the normalized name is unchanged', async () => {
    const { service, prisma, audit } = makeService({ id, businessName: 'Mama T Bakery', userId: 'u1' });
    const res = await service.update(id, actorId, '  Mama   T  Bakery ');
    expect(res).toEqual({ id, business_name: 'Mama T Bakery' });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.customer.update).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('blocks duplicate business names belonging to another customer', async () => {
    const { service, prisma, audit } = makeService(
      { id, businessName: 'Mama T Bakery', userId: 'u1' },
      [{ id: '33333333-3333-4333-8333-333333333333' }],
    );
    await expect(service.update(id, actorId, 'joy store')).rejects.toBeInstanceOf(AppError);
    await expect(service.update(id, actorId, 'joy store')).rejects.toMatchObject({ status: 409, code: 'business_name_taken' });
    expect(prisma.customer.update).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('updates casing or spacing without sending a notification', async () => {
    const { service, prisma, audit } = makeService({ id, businessName: 'mama  t bakery', userId: 'u1' });
    const res = await service.update(id, actorId, 'Mama T Bakery', '127.0.0.1');
    expect(res).toEqual({ id, business_name: 'Mama T Bakery' });
    expect(prisma.customer.update).toHaveBeenCalledWith({ where: { id }, data: { businessName: 'Mama T Bakery' } });
    expect(audit.log).toHaveBeenCalledWith({
      actorUserId: actorId,
      action: 'customer.rename',
      entityType: 'customer',
      entityId: id,
      before: { business_name: 'mama  t bakery' },
      after: { business_name: 'Mama T Bakery' },
      ip: '127.0.0.1',
    });
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('updates name, logs audit event, and notifies a claimed customer', async () => {
    const { service, prisma, audit } = makeService({ id, businessName: 'Mama T Shop', userId: 'u1' });
    const res = await service.update(id, actorId, '  Mama   T  Bakery  ', '10.0.0.1');
    expect(res).toEqual({ id, business_name: 'Mama T Bakery' });
    expect(prisma.customer.update).toHaveBeenCalledWith({ where: { id }, data: { businessName: 'Mama T Bakery' } });
    expect(audit.log).toHaveBeenCalledWith({
      actorUserId: actorId,
      action: 'customer.rename',
      entityType: 'customer',
      entityId: id,
      before: { business_name: 'Mama T Shop' },
      after: { business_name: 'Mama T Bakery' },
      ip: '10.0.0.1',
    });
    expect(prisma.notification.create).toHaveBeenCalledWith({
      data: {
        userId: 'u1',
        type: 'account_update',
        title: 'Business name updated',
        body: 'Your business name is now Mama T Bakery.',
        scheduledFor: undefined,
        target: undefined,
      },
    });
  });

  it('updates an unclaimed customer without notifying', async () => {
    const { service, prisma } = makeService({ id, businessName: 'Old Import', userId: null });
    const res = await service.update(id, actorId, 'Fixed Import');
    expect(res).toEqual({ id, business_name: 'Fixed Import' });
    expect(prisma.customer.update).toHaveBeenCalledWith({ where: { id }, data: { businessName: 'Fixed Import' } });
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });
});
