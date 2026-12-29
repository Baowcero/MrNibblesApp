import { Prisma } from '@prisma/client';
import { AuthService } from './auth.service.js';

function makeAuth(overrides: {
  areaFindFirst?: ReturnType<typeof vi.fn>;
  areaFindUnique?: ReturnType<typeof vi.fn>;
  areaCreate?: ReturnType<typeof vi.fn>;
}) {
  const tx = {
    customerLocation: {
      count: vi.fn().mockResolvedValue(0),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      create: vi.fn().mockResolvedValue({ id: 'loc-1' }),
    },
  };
  const prisma = {
    customer: {
      findUnique: vi.fn().mockResolvedValue({ id: 'cust-1', businessName: 'Test Shop', status: 'active' }),
    },
    user: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'user-1',
        fullName: 'Ada',
        phone: '+2348030000000',
        email: null,
        isActive: true,
        mustChangePassword: false,
        roles: [],
      }),
    },
    customerLocation: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue({ id: 'loc-1', customerId: 'cust-1', isActive: true }),
    },
    area: {
      findFirst: overrides.areaFindFirst ?? vi.fn().mockResolvedValue(null),
      findUnique: overrides.areaFindUnique ?? vi.fn().mockResolvedValue(null),
      create: overrides.areaCreate ?? vi.fn(),
    },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const service = new AuthService(prisma as never, {} as never, {} as never);
  return { service, prisma, tx };
}

describe('AuthService area resolution', () => {
  it('reuses an existing area matching area_name case-insensitively', async () => {
    const areaFindFirst = vi.fn().mockResolvedValue({ id: 'area-1', name: 'TAKI' });
    const areaCreate = vi.fn();
    const { service, tx } = makeAuth({ areaFindFirst, areaCreate });

    await service.addLocation('user-1', { label: 'Shop', address: '12 Main Street', area_name: '  taki  ' });

    expect(areaFindFirst).toHaveBeenCalledWith({ where: { name: { equals: 'taki', mode: 'insensitive' } } });
    expect(areaCreate).not.toHaveBeenCalled();
    expect(tx.customerLocation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ areaId: 'area-1', label: 'Shop' }),
    });
  });

  it('creates a new area when typed area_name does not exist', async () => {
    const areaFindFirst = vi.fn().mockResolvedValue(null);
    const areaCreate = vi.fn().mockResolvedValue({ id: 'area-new', name: 'New Layout' });
    const { service, tx } = makeAuth({ areaFindFirst, areaCreate });

    await service.addLocation('user-1', { label: 'Shop', address: '12 Main Street', area_name: '  New   Layout  ' });

    expect(areaCreate).toHaveBeenCalledWith({ data: { name: 'New Layout' } });
    expect(tx.customerLocation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ areaId: 'area-new' }),
    });
  });

  it('recovers from concurrent duplicate area creation (P2002)', async () => {
    const p2002 = new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: '6.19.0' });
    const areaFindFirst = vi.fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'area-race', name: 'Sabo' });
    const areaCreate = vi.fn().mockRejectedValue(p2002);
    const { service, tx } = makeAuth({ areaFindFirst, areaCreate });

    await service.addLocation('user-1', { label: 'Shop', address: '12 Main Street', area_name: 'Sabo' });

    expect(areaFindFirst).toHaveBeenCalledTimes(2);
    expect(tx.customerLocation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ areaId: 'area-race' }),
    });
  });

  it('rejects when neither area_id nor area_name is provided', async () => {
    const { service } = makeAuth({});
    await expect(service.addLocation('user-1', { label: 'Shop', address: '12 Main Street' })).rejects.toMatchObject({
      status: 400,
      code: 'area_required',
    });
  });

  it('still accepts existing area_id lookups', async () => {
    const areaFindUnique = vi.fn().mockResolvedValue({ id: 'area-id-1', name: 'TAKI' });
    const { service, tx } = makeAuth({ areaFindUnique });

    await service.addLocation('user-1', { label: 'Shop', address: '12 Main Street', area_id: 'area-id-1' });

    expect(areaFindUnique).toHaveBeenCalledWith({ where: { id: 'area-id-1' } });
    expect(tx.customerLocation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ areaId: 'area-id-1' }),
    });
  });
});
