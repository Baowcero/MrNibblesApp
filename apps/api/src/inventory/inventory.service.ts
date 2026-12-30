import { notifyRoles } from '../notifications/queue.js';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { isFuture, lagosDayRange, lagosToday, toDateOnly } from '../common/dates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  AddRunBatchDto, AdjustmentDto, CreateMaterialDto, DailyCountDto, LeftoverDto, ReceiptDto, RecordDispatchDto, RecordRunDto, UpdateMaterialDto,
} from './dto.js';

const D = (n: number) => new Prisma.Decimal(n);
const num = (d: Prisma.Decimal | null | undefined) => (d ? Number(d) : 0);

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------ raw materials

  /** Stock is always the sum of movements (received +, used in a run -, adjustments +/-). */
  private async stockByMaterial(until?: Date): Promise<Map<string, Prisma.Decimal>> {
    const rows = await this.prisma.rawMaterialMovement.groupBy({
      by: ['rawMaterialId'],
      where: until ? { createdAt: { lt: until } } : {},
      _sum: { quantity: true },
    });
    return new Map(rows.map((r) => [r.rawMaterialId, r._sum.quantity ?? D(0)]));
  }

  async listMaterials() {
    const [materials, stock] = await Promise.all([
      this.prisma.rawMaterial.findMany({ orderBy: { name: 'asc' } }),
      this.stockByMaterial(),
    ]);
    return {
      data: materials.map((m) => {
        const inStock = num(stock.get(m.id));
        return {
          id: m.id,
          name: m.name,
          unit: m.unit,
          in_stock: inStock,
          reorder_level: m.reorderLevel ? Number(m.reorderLevel) : null,
          below_reorder_level: m.reorderLevel ? inStock <= Number(m.reorderLevel) : false,
          is_active: m.isActive,
        };
      }),
    };
  }

  async createMaterial(actorId: string, dto: CreateMaterialDto) {
    const exists = await this.prisma.rawMaterial.findFirst({ where: { name: { equals: dto.name.trim(), mode: 'insensitive' } } });
    if (exists) throw new AppError(409, 'material_exists', 'A raw material with this name already exists');
    const m = await this.prisma.rawMaterial.create({
      data: { name: dto.name.trim().toLowerCase(), unit: dto.unit.trim(), reorderLevel: dto.reorder_level != null ? D(dto.reorder_level) : null },
    });
    await this.audit.log({ actorUserId: actorId, action: 'material.create', entityType: 'raw_material', entityId: m.id, after: { name: m.name, unit: m.unit } });
    return { id: m.id, name: m.name, unit: m.unit };
  }

  /** Units differ per material and are set here when the store keeper confirms them. */
  async updateMaterial(actorId: string, id: string, dto: UpdateMaterialDto) {
    const before = await this.prisma.rawMaterial.findUnique({ where: { id } });
    if (!before) throw new AppError(404, 'material_not_found', 'Raw material not found');
    const m = await this.prisma.rawMaterial.update({
      where: { id },
      data: {
        ...(dto.unit !== undefined ? { unit: dto.unit.trim() } : {}),
        ...(dto.reorder_level !== undefined ? { reorderLevel: D(dto.reorder_level) } : {}),
        ...(dto.is_active !== undefined ? { isActive: dto.is_active } : {}),
      },
    });
    await this.audit.log({
      actorUserId: actorId, action: 'material.update', entityType: 'raw_material', entityId: id,
      before: { unit: before.unit, reorder_level: before.reorderLevel ? Number(before.reorderLevel) : null, is_active: before.isActive },
      after: { unit: m.unit, reorder_level: m.reorderLevel ? Number(m.reorderLevel) : null, is_active: m.isActive },
    });
    return { id: m.id, unit: m.unit, reorder_level: m.reorderLevel ? Number(m.reorderLevel) : null, is_active: m.isActive };
  }

  private async assertMaterials(ids: string[]) {
    const found = await this.prisma.rawMaterial.findMany({ where: { id: { in: ids }, isActive: true } });
    if (found.length !== new Set(ids).size) throw new AppError(400, 'invalid_material', 'One of the raw materials does not exist or is switched off');
  }

  /**
   * Tells production, the store keeper and the CEO when stock has just dropped to its reorder level.
   * Only the moment it crosses is announced, so the same material does not alert on every run.
   */
  private async alertIfLow(used: { id: string; quantity: number }[]) {
    try {
      const ids = used.filter((u) => u.quantity > 0).map((u) => u.id);
      if (ids.length === 0) return;
      const mats = await this.prisma.rawMaterial.findMany({ where: { id: { in: ids }, isActive: true, reorderLevel: { not: null } } });
      const stock = await this.stockByMaterial();
      for (const m of mats) {
        const now = Number(stock.get(m.id) ?? 0);
        const before = now + (used.find((u) => u.id === m.id)?.quantity ?? 0);
        if (now <= Number(m.reorderLevel) && before > Number(m.reorderLevel)) {
          await notifyRoles(this.prisma, ['production', 'store_keeper', 'ceo'], {
            type: 'order_status',
            title: 'Low stock',
            body: `${m.name} is down to ${now}${m.unit ? ` ${m.unit}` : ''}. Time to reorder.`,
            target: 'stock:low',
          });
        }
      }
    } catch { /* an alert must never fail the stock change that caused it */ }
  }

  async receive(actorId: string, dto: ReceiptDto) {
    await this.assertMaterials(dto.items.map((i) => i.raw_material_id));
    await this.prisma.rawMaterialMovement.createMany({
      data: dto.items.map((i) => ({ rawMaterialId: i.raw_material_id, movementType: 'received' as const, quantity: D(i.quantity), recordedById: actorId })),
    });
    return { received: dto.items.length };
  }

  async adjust(actorId: string, dto: AdjustmentDto) {
    if (dto.quantity === 0) throw new AppError(400, 'zero_adjustment', 'The adjustment cannot be zero');
    await this.assertMaterials([dto.raw_material_id]);
    const m = await this.prisma.rawMaterialMovement.create({
      data: { rawMaterialId: dto.raw_material_id, movementType: 'adjustment', quantity: D(dto.quantity), recordedById: actorId },
    });
    if (dto.quantity < 0) await this.alertIfLow([{ id: dto.raw_material_id, quantity: -dto.quantity }]);
    await this.audit.log({ actorUserId: actorId, action: 'stock.adjust', entityType: 'raw_material', entityId: dto.raw_material_id, after: { quantity: dto.quantity, reason: dto.reason } });
    return { id: m.id };
  }

  // ------------------------------------------------------------ daily count

  /** Compares what was counted with what the movements say should be there. */
  async recordCount(actorId: string, dto: DailyCountDto) {
    const date = dto.count_date ?? lagosToday();
    if (isFuture(date)) throw new AppError(400, 'future_date', 'The count date cannot be in the future');
    await this.assertMaterials(dto.counts.map((c) => c.raw_material_id));

    const end = lagosDayRange(date).lt;
    const stock = await this.stockByMaterial(end);
    try {
      const rows = await this.prisma.$transaction(
        dto.counts.map((c) => {
          const expected = stock.get(c.raw_material_id) ?? D(0);
          const counted = D(c.counted_quantity);
          return this.prisma.dailyStockCount.create({
            data: { countDate: toDateOnly(date), rawMaterialId: c.raw_material_id, countedQuantity: counted, expectedQuantity: expected, variance: counted.minus(expected), countedById: actorId },
          });
        }),
      );
      return { date, data: rows.map((r) => ({ raw_material_id: r.rawMaterialId, counted: Number(r.countedQuantity), expected: Number(r.expectedQuantity), variance: Number(r.variance) })) };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError(409, 'already_counted', 'Some of these materials were already counted for this date. Correct a wrong count with an adjustment.');
      }
      throw e;
    }
  }

  async counts(date?: string) {
    const d = date ?? lagosToday();
    const rows = await this.prisma.dailyStockCount.findMany({
      where: { countDate: toDateOnly(d) },
      include: { rawMaterial: true, countedBy: true },
      orderBy: { rawMaterial: { name: 'asc' } },
    });
    return {
      date: d,
      data: rows.map((r) => ({
        raw_material_id: r.rawMaterialId, name: r.rawMaterial.name, unit: r.rawMaterial.unit,
        counted: Number(r.countedQuantity), expected: Number(r.expectedQuantity), variance: Number(r.variance), counted_by: r.countedBy.fullName,
      })),
    };
  }

  // ------------------------------------------------------------ production runs

  /** One morning and one night run a day. Accepts batches (preferred) or legacy outputs totals. */
  async recordRun(actorId: string, dto: RecordRunDto) {
    const date = dto.run_date ?? lagosToday();
    if (isFuture(date)) throw new AppError(400, 'future_date', 'The run date cannot be in the future');

    const rawBatches = dto.batches?.length
      ? dto.batches.map((b) => ({
          note: b.note?.trim() || null,
          items: b.items.filter((i) => i.quantity > 0),
        })).filter((b) => b.items.length > 0)
      : dto.outputs?.length
        ? [{ note: null, items: dto.outputs.filter((o) => o.quantity > 0) }].filter((b) => b.items.length > 0)
        : [];

    if (rawBatches.length === 0) throw new AppError(400, 'no_output', 'Enter how much bread the run made');

    const totals = new Map<string, number>();
    for (const batch of rawBatches) {
      const seen = new Set<string>();
      for (const item of batch.items) {
        if (seen.has(item.product_id)) throw new AppError(400, 'duplicate_product', 'Each bread type can appear once per batch');
        seen.add(item.product_id);
        totals.set(item.product_id, (totals.get(item.product_id) ?? 0) + item.quantity);
      }
    }

    const productIds = [...totals.keys()];
    const products = await this.prisma.product.findMany({ where: { id: { in: productIds }, isActive: true } });
    if (products.length !== productIds.length) throw new AppError(400, 'invalid_product', 'One of the products does not exist');
    const materials = dto.materials ?? [];
    if (materials.length) await this.assertMaterials(materials.map((m) => m.raw_material_id));

    try {
      const run = await this.prisma.$transaction(async (tx) => {
        const created = await tx.productionRun.create({
          data: { runDate: toDateOnly(date), runType: dto.run_type, recordedById: actorId, note: dto.note?.trim() || null },
        });
        await tx.productionRunOutput.createMany({
          data: [...totals.entries()].map(([productId, quantity]) => ({ runId: created.id, productId, quantity })),
        });
        for (let idx = 0; idx < rawBatches.length; idx++) {
          const b = rawBatches[idx]!;
          const batch = await tx.productionRunBatch.create({
            data: { runId: created.id, batchNo: idx + 1, note: b.note, recordedById: actorId },
          });
          await tx.productionRunBatchItem.createMany({
            data: b.items.map((i) => ({ batchId: batch.id, productId: i.product_id, quantity: i.quantity })),
          });
          await tx.breadStockMovement.createMany({
            data: b.items.map((i) => ({ productId: i.product_id, movementType: 'produced' as const, quantity: i.quantity, runId: created.id, recordedById: actorId })),
          });
        }
        if (materials.length) {
          await tx.rawMaterialMovement.createMany({
            data: materials.map((m) => ({ rawMaterialId: m.raw_material_id, movementType: 'used_in_run' as const, quantity: D(m.quantity).negated(), runId: created.id, recordedById: actorId })),
          });
        }
        await tx.auditLog.create({
          data: {
            actorUserId: actorId,
            action: 'production.run_record',
            entityType: 'production_run',
            entityId: created.id,
            after: { run_date: date, run_type: dto.run_type, batches: rawBatches.length, total: [...totals.values()].reduce((a, b) => a + b, 0) },
          },
        });
        return created;
      });
      await this.alertIfLow(materials.map((m) => ({ id: m.raw_material_id, quantity: Number(m.quantity) })));
      return { id: run.id, run_date: date, run_type: dto.run_type, batches_count: rawBatches.length };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError(409, 'run_already_recorded', `The ${dto.run_type} run for ${date} is already recorded`);
      }
      throw e;
    }
  }

  /** Appends an additional batch to today's already-recorded morning or night run. */
  async addRunBatch(actorId: string, runId: string, dto: AddRunBatchDto) {
    const items = dto.items.filter((i) => i.quantity > 0);
    if (items.length === 0) throw new AppError(400, 'no_output', 'Enter how much bread this batch made');
    const productIds = [...new Set(items.map((i) => i.product_id))];
    if (productIds.length !== items.length) throw new AppError(400, 'duplicate_product', 'Each bread type can appear once per batch');
    const products = await this.prisma.product.findMany({ where: { id: { in: productIds }, isActive: true } });
    if (products.length !== productIds.length) throw new AppError(400, 'invalid_product', 'One of the products does not exist');
    const materials = dto.materials ?? [];
    if (materials.length) await this.assertMaterials(materials.map((m) => m.raw_material_id));

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM production_runs WHERE id = ${runId}::uuid FOR UPDATE`;
      const run = await tx.productionRun.findUnique({ where: { id: runId } });
      if (!run) throw new AppError(404, 'run_not_found', 'Production run not found');
      const runDate = run.runDate.toISOString().slice(0, 10);
      if (runDate !== lagosToday()) {
        throw new AppError(409, 'run_closed', 'Extra batches can only be added to today’s run');
      }

      const agg = await tx.productionRunBatch.aggregate({ where: { runId }, _max: { batchNo: true } });
      const batchNo = (agg._max.batchNo ?? 0) + 1;
      const batch = await tx.productionRunBatch.create({
        data: { runId, batchNo, note: dto.note?.trim() || null, recordedById: actorId },
      });
      await tx.productionRunBatchItem.createMany({
        data: items.map((i) => ({ batchId: batch.id, productId: i.product_id, quantity: i.quantity })),
      });
      for (const i of items) {
        await tx.productionRunOutput.upsert({
          where: { runId_productId: { runId, productId: i.product_id } },
          update: { quantity: { increment: i.quantity } },
          create: { runId, productId: i.product_id, quantity: i.quantity },
        });
      }
      await tx.breadStockMovement.createMany({
        data: items.map((i) => ({ productId: i.product_id, movementType: 'produced' as const, quantity: i.quantity, runId, recordedById: actorId })),
      });
      if (materials.length) {
        await tx.rawMaterialMovement.createMany({
          data: materials.map((m) => ({ rawMaterialId: m.raw_material_id, movementType: 'used_in_run' as const, quantity: D(m.quantity).negated(), runId, recordedById: actorId })),
        });
      }
      const total = items.reduce((n, i) => n + i.quantity, 0);
      await tx.auditLog.create({
        data: {
          actorUserId: actorId,
          action: 'production.batch_add',
          entityType: 'production_run',
          entityId: runId,
          after: { batch_id: batch.id, batch_no: batchNo, total, items: items.map((i) => ({ product_id: i.product_id, quantity: i.quantity })) },
        },
      });
      return { id: batch.id, run_id: runId, batch_no: batchNo, total };
    });

    await this.alertIfLow(materials.map((m) => ({ id: m.raw_material_id, quantity: Number(m.quantity) })));
    return result;
  }

  async runs(from?: string, to?: string) {
    const end = to ?? lagosToday();
    const start = from ?? new Date(toDateOnly(end).getTime() - 6 * 86_400_000).toISOString().slice(0, 10);
    const runs = await this.prisma.productionRun.findMany({
      where: { runDate: { gte: toDateOnly(start), lte: toDateOnly(end) } },
      orderBy: [{ runDate: 'desc' }, { runType: 'asc' }],
      include: {
        outputs: { include: { product: true } },
        batches: { orderBy: { batchNo: 'asc' }, include: { items: { include: { product: true } }, recordedBy: true } },
        materials: { include: { rawMaterial: true } },
        recordedBy: true,
      },
    });
    return {
      from: start, to: end,
      data: runs.map((r) => ({
        id: r.id, run_date: r.runDate.toISOString().slice(0, 10), run_type: r.runType, note: r.note, recorded_by: r.recordedBy.fullName,
        outputs: r.outputs.map((o) => ({ product_id: o.productId, name: o.product.name, quantity: o.quantity })),
        batches: r.batches.map((b) => ({
          id: b.id,
          batch_no: b.batchNo,
          note: b.note,
          recorded_by: b.recordedBy.fullName,
          recorded_at: b.recordedAt,
          total: b.items.reduce((n, i) => n + i.quantity, 0),
          items: b.items.map((i) => ({ product_id: i.productId, name: i.product.name, quantity: i.quantity })),
        })),
        materials_used: r.materials.map((m) => ({ raw_material_id: m.rawMaterialId, name: m.rawMaterial.name, unit: m.rawMaterial.unit, quantity: Math.abs(Number(m.quantity)) })),
      })),
    };
  }

  // ------------------------------------------------------------ bread

  private async producedByProduct(date: string): Promise<Map<string, number>> {
    const rows = await this.prisma.productionRunOutput.groupBy({
      by: ['productId'],
      where: { run: { runDate: toDateOnly(date) } },
      _sum: { quantity: true },
    });
    return new Map(rows.map((r) => [r.productId, r._sum.quantity ?? 0]));
  }

  /** Bread movements for one Lagos day: made, delivered, returned, leftover and distributor dispatch totals. */
  async bread(date?: string) {
    const d = date ?? lagosToday();
    const day = toDateOnly(d);
    const [rows, producedMap, dispatchRows, products] = await Promise.all([
      this.prisma.breadStockMovement.groupBy({ by: ['productId', 'movementType'], where: { createdAt: lagosDayRange(d) }, _sum: { quantity: true } }),
      this.producedByProduct(d),
      this.prisma.distributorBreadMovement.groupBy({ by: ['productId', 'movementType'], where: { dispatchDate: day }, _sum: { quantity: true } }),
      this.prisma.product.findMany({ orderBy: { code: 'asc' } }),
    ]);
    return {
      date: d,
      data: products.map((p) => {
        const sum = (t: string) => rows.find((r) => r.productId === p.id && r.movementType === t)?._sum.quantity ?? 0;
        const distSum = (t: string) => dispatchRows.find((r) => r.productId === p.id && r.movementType === t)?._sum.quantity ?? 0;
        const produced = producedMap.get(p.id) ?? sum('produced');
        const dispatched = distSum('dispatched');
        const distributorReturned = distSum('returned');
        const netDispatched = dispatched - distributorReturned;
        return {
          product_id: p.id,
          name: p.name,
          produced,
          delivered: sum('delivered'),
          returned: sum('returned'),
          leftover_to_sales: sum('leftover_to_sales'),
          dispatched,
          distributor_returned: distributorReturned,
          net_dispatched: netDispatched,
          remaining: produced - netDispatched,
        };
      }),
    };
  }

  async leftover(actorId: string, dto: LeftoverDto) {
    const product = await this.prisma.product.findUnique({ where: { id: dto.product_id } });
    if (!product) throw new AppError(404, 'product_not_found', 'Product not found');
    const m = await this.prisma.breadStockMovement.create({
      data: { productId: dto.product_id, movementType: 'leftover_to_sales', quantity: dto.quantity, recordedById: actorId },
    });
    return { id: m.id };
  }

  // ------------------------------------------------------------ distributor bread dispatch & returns

  /** Daily dispatch summary: bread made vs given to each distributor, returned, and remaining. */
  async dispatch(date?: string) {
    const d = date ?? lagosToday();
    const day = toDateOnly(d);
    const [products, producedMap, movements, allDistributors, delivered] = await Promise.all([
      this.prisma.product.findMany({ orderBy: { code: 'asc' } }),
      this.producedByProduct(d),
      this.prisma.distributorBreadMovement.findMany({
        where: { dispatchDate: day },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          distributor: { include: { user: { select: { fullName: true, phone: true, isActive: true } } } },
          product: { select: { name: true } },
          recordedBy: { select: { fullName: true } },
        },
      }),
      this.prisma.distributor.findMany({
        include: { user: { select: { fullName: true, phone: true, isActive: true } } },
        orderBy: { user: { fullName: 'asc' } },
      }),
      this.prisma.delivery.findMany({
        where: { order: { deliveryDate: day, status: 'delivered' } },
        select: { distributorId: true, order: { select: { items: { select: { productId: true, quantity: true } } } } },
      }),
    ]);

    const distProdSum = (distId: string | null, productId: string, type: 'dispatched' | 'returned') =>
      movements
        .filter((m) => (distId === null || m.distributorId === distId) && m.productId === productId && m.movementType === type)
        .reduce((n, m) => n + m.quantity, 0);

    const productSummary = products.map((p) => {
      const produced = producedMap.get(p.id) ?? 0;
      const dispatched = distProdSum(null, p.id, 'dispatched');
      const returned = distProdSum(null, p.id, 'returned');
      const netDispatched = dispatched - returned;
      return {
        product_id: p.id,
        name: p.name,
        produced,
        dispatched,
        returned,
        net_dispatched: netDispatched,
        remaining: produced - netDispatched,
      };
    });

    const totals = productSummary.reduce(
      (acc, p) => ({
        produced: acc.produced + p.produced,
        dispatched: acc.dispatched + p.dispatched,
        returned: acc.returned + p.returned,
        net_dispatched: acc.net_dispatched + p.net_dispatched,
        remaining: acc.remaining + p.remaining,
      }),
      { produced: 0, dispatched: 0, returned: 0, net_dispatched: 0, remaining: 0 },
    );

    const activeDistIds = new Set(allDistributors.filter((x) => x.isActive && x.user.isActive).map((x) => x.id));
    for (const m of movements) activeDistIds.add(m.distributorId);
    for (const dl of delivered) activeDistIds.add(dl.distributorId);

    const distributors = allDistributors
      .filter((x) => activeDistIds.has(x.id))
      .map((dist) => {
        const byProduct = products.map((p) => {
          const dispatched = distProdSum(dist.id, p.id, 'dispatched');
          const returned = distProdSum(dist.id, p.id, 'returned');
          const orderDelivered = delivered
            .filter((dl) => dl.distributorId === dist.id)
            .reduce((n, dl) => n + dl.order.items.filter((i) => i.productId === p.id).reduce((s, i) => s + i.quantity, 0), 0);
          return {
            product_id: p.id,
            name: p.name,
            dispatched,
            returned,
            net_out: dispatched - returned,
            order_delivered: orderDelivered,
          };
        });
        return {
          id: dist.id,
          full_name: dist.user.fullName,
          phone: dist.user.phone,
          is_active: dist.isActive && dist.user.isActive,
          by_product: byProduct,
          total_dispatched: byProduct.reduce((n, b) => n + b.dispatched, 0),
          total_returned: byProduct.reduce((n, b) => n + b.returned, 0),
          total_net_out: byProduct.reduce((n, b) => n + b.net_out, 0),
          total_order_delivered: byProduct.reduce((n, b) => n + b.order_delivered, 0),
        };
      });

    return {
      date: d,
      products: productSummary,
      totals,
      distributors,
      movements: movements.map((m) => ({
        id: m.id,
        movement_type: m.movementType,
        distributor_id: m.distributorId,
        distributor_name: m.distributor.user.fullName,
        product_id: m.productId,
        product_name: m.product.name,
        quantity: m.quantity,
        note: m.note,
        recorded_by: m.recordedBy.fullName,
        created_at: m.createdAt,
      })),
    };
  }

  /** Records bread handed to or returned by a distributor. Warns (does not block) when dispatched exceeds bread made. */
  async recordDispatch(actorId: string, dto: RecordDispatchDto) {
    const date = dto.date ?? lagosToday();
    if (isFuture(date)) throw new AppError(400, 'future_date', 'The dispatch date cannot be in the future');
    const day = toDateOnly(date);

    const items = dto.items.filter((i) => i.quantity > 0);
    if (items.length === 0) throw new AppError(400, 'no_quantity', 'Enter how many loaves to record');
    const productIds = [...new Set(items.map((i) => i.product_id))];
    if (productIds.length !== items.length) throw new AppError(400, 'duplicate_product', 'Each bread type can appear once');

    const distributor = await this.prisma.distributor.findUnique({
      where: { id: dto.distributor_id },
      include: { user: { select: { fullName: true, isActive: true } } },
    });
    if (!distributor) throw new AppError(404, 'distributor_not_found', 'Distributor not found');
    if (dto.movement_type === 'dispatched' && (!distributor.isActive || !distributor.user.isActive)) {
      throw new AppError(409, 'distributor_inactive', 'This distributor is inactive');
    }

    const products = await this.prisma.product.findMany({ where: { id: { in: productIds }, isActive: true } });
    if (products.length !== productIds.length) throw new AppError(400, 'invalid_product', 'One of the products does not exist');

    const warnings: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM distributors WHERE id = ${distributor.id}::uuid FOR UPDATE`;

      if (dto.movement_type === 'returned') {
        const existing = await tx.distributorBreadMovement.groupBy({
          by: ['productId', 'movementType'],
          where: { dispatchDate: day, distributorId: distributor.id, productId: { in: productIds } },
          _sum: { quantity: true },
        });
        for (const item of items) {
          const dispatched = existing.find((r) => r.productId === item.product_id && r.movementType === 'dispatched')?._sum.quantity ?? 0;
          const alreadyReturned = existing.find((r) => r.productId === item.product_id && r.movementType === 'returned')?._sum.quantity ?? 0;
          const maxReturn = dispatched - alreadyReturned;
          if (item.quantity > maxReturn) {
            const pName = products.find((p) => p.id === item.product_id)?.name ?? 'Bread';
            throw new AppError(
              409,
              'return_exceeds_dispatched',
              `${pName}: cannot return ${item.quantity} loaves (only ${Math.max(0, maxReturn)} currently out with ${distributor.user.fullName})`,
            );
          }
        }
      }

      await tx.distributorBreadMovement.createMany({
        data: items.map((i) => ({
          dispatchDate: day,
          distributorId: distributor.id,
          productId: i.product_id,
          movementType: dto.movement_type,
          quantity: i.quantity,
          note: dto.note?.trim() || null,
          recordedById: actorId,
        })),
      });

      await tx.auditLog.create({
        data: {
          actorUserId: actorId,
          action: dto.movement_type === 'dispatched' ? 'distributor.bread_dispatched' : 'distributor.bread_returned',
          entityType: 'distributor',
          entityId: distributor.id,
          after: { date, items: items.map((i) => ({ product_id: i.product_id, quantity: i.quantity })), note: dto.note?.trim() || null },
        },
      });

      if (dto.movement_type === 'dispatched') {
        const [producedRows, dispatchRows] = await Promise.all([
          tx.productionRunOutput.groupBy({
            by: ['productId'],
            where: { run: { runDate: day }, productId: { in: productIds } },
            _sum: { quantity: true },
          }),
          tx.distributorBreadMovement.groupBy({
            by: ['productId', 'movementType'],
            where: { dispatchDate: day, productId: { in: productIds } },
            _sum: { quantity: true },
          }),
        ]);
        for (const item of items) {
          const produced = producedRows.find((r) => r.productId === item.product_id)?._sum.quantity ?? 0;
          const dispatched = dispatchRows.find((r) => r.productId === item.product_id && r.movementType === 'dispatched')?._sum.quantity ?? 0;
          const returned = dispatchRows.find((r) => r.productId === item.product_id && r.movementType === 'returned')?._sum.quantity ?? 0;
          const net = dispatched - returned;
          if (net > produced) {
            const pName = products.find((p) => p.id === item.product_id)?.name ?? 'Bread';
            warnings.push(`${pName}: ${net} loaves given out exceeds ${produced} recorded as made (${net - produced} over).`);
          }
        }
      }
    });

    return { recorded: items.length, date, distributor_id: distributor.id, movement_type: dto.movement_type, warnings };
  }
}
