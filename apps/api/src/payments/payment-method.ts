import { Body, Controller, HttpCode, Injectable, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { IsIn } from 'class-validator';
import { AppError } from '../common/app-error.js';
import { AuthUser, CurrentUser, Roles } from '../common/auth.js';
import { paystackFeeKobo } from '../common/money.js';
import { notifyRoles, queueNotification } from '../notifications/queue.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PaymentsService } from './payments.service.js';

export class ChangeMethodDto {
  @IsIn(['paystack', 'office_cash', 'bank_transfer']) payment_method!: 'paystack' | 'office_cash' | 'bank_transfer';
}

@Injectable()
export class PaymentMethodService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
  ) {}

  /**
   * Switches an unpaid order between Paystack and office cash. The Paystack fee is added or removed,
   * so the order total and the payment amount change with it. Only before any money has been received.
   */
  async change(userId: string, orderId: string, method: 'paystack' | 'office_cash' | 'bank_transfer') {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, customer: { userId } },
      include: { payments: { orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    if (!order) throw new AppError(404, 'order_not_found', 'Order not found');
    const payment = order.payments[0];
    if (!payment) throw new AppError(409, 'no_payment', 'This order has no payment record');
    if (order.status !== 'placed' || payment.status !== 'pending') {
      throw new AppError(409, 'cannot_change_method', 'The payment method can only be changed before the order is paid');
    }
    if (payment.method === method) return this.present(order.id, payment.method, order.paystackFeeKobo, order.totalKobo);

    // If a Paystack checkout was already opened, make sure it was not completed in the meantime.
    if (payment.method === 'paystack' && payment.paystackReference) {
      let result;
      try {
        result = await this.payments.settleReference(payment.paystackReference);
      } catch (e) {
        if (e instanceof AppError && e.code === 'payment_not_found') result = { settled: false };
        else throw new AppError(503, 'could_not_check_payment', 'We could not check your Paystack payment just now. Please try again in a moment.');
      }
      if (result.settled) throw new AppError(409, 'order_already_paid', 'Your Paystack payment just went through, so this order is paid');
    }

    const fee = method === 'paystack' ? paystackFeeKobo(order.subtotalKobo) : 0n;
    const total = order.subtotalKobo + fee;
    await this.prisma.$transaction([
      this.prisma.payment.update({ where: { id: payment.id }, data: { method, amountKobo: total, feeKobo: fee, paystackReference: null } }),
      this.prisma.order.update({ where: { id: order.id }, data: { paystackFeeKobo: fee, totalKobo: total } }),
      this.prisma.auditLog.create({
        data: { actorUserId: userId, action: 'payment.change_method', entityType: 'order', entityId: order.id, before: { method: payment.method }, after: { method, total_kobo: Number(total) } },
      }),
    ]);
    return this.present(order.id, method, fee, total);
  }

  /**
   * The customer cancels an order that has not been paid. Paid orders cannot be cancelled here (refunds are handled by the bakery).
   * If a Paystack checkout was opened, it is checked first so money that just arrived is never ignored.
   */
  async cancel(userId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, customer: { userId } },
      include: { payments: { orderBy: { createdAt: 'desc' }, take: 1 }, customer: true },
    });
    if (!order) throw new AppError(404, 'order_not_found', 'Order not found');
    const payment = order.payments[0];
    if (order.status !== 'placed' || (payment && payment.status !== 'pending')) {
      throw new AppError(409, 'cannot_cancel', 'Only orders that are not paid yet can be cancelled');
    }
    if (payment?.method === 'paystack' && payment.paystackReference) {
      let result;
      try {
        result = await this.payments.settleReference(payment.paystackReference);
      } catch (e) {
        if (e instanceof AppError && e.code === 'payment_not_found') result = { settled: false };
        else throw new AppError(503, 'could_not_check_payment', 'We could not check your payment just now. Please try again in a moment.');
      }
      if (result.settled) throw new AppError(409, 'order_already_paid', 'Your payment just went through, so this order is paid and cannot be cancelled');
    }
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.order.updateMany({ where: { id: order.id, status: 'placed' }, data: { status: 'cancelled' } });
      if (claimed.count === 0) throw new AppError(409, 'cannot_cancel', 'Only orders that are not paid yet can be cancelled');
      if (payment) await tx.payment.updateMany({ where: { id: payment.id, status: 'pending' }, data: { status: 'failed' } });
      await tx.orderStatusHistory.create({
        data: { orderId: order.id, fromStatus: 'placed', toStatus: 'cancelled', changedById: userId, note: 'Cancelled by the customer' },
      });
      await tx.auditLog.create({
        data: { actorUserId: userId, action: 'order.cancelled', entityType: 'order', entityId: order.id, after: { order_no: order.orderNo } },
      });
      await notifyRoles(tx, ['sales', 'accounts', 'ceo'], {
        type: 'order_status',
        title: 'Order cancelled',
        body: `${order.orderNo} · ${order.customer.businessName} cancelled the order before paying.`,
        target: `order:${order.id}`,
      });
      await queueNotification(tx, { userId, type: 'order_status', title: 'Order cancelled', body: `Order ${order.orderNo} is cancelled.`, target: `order:${order.id}` });
    });
    return { order_id: order.id, status: 'cancelled' };
  }

  private present(orderId: string, method: string, fee: bigint, total: bigint) {
    return { order_id: orderId, payment_method: method, paystack_fee_kobo: Number(fee), total_kobo: Number(total) };
  }
}

@Roles('customer')
@Controller('orders')
export class PaymentMethodController {
  constructor(private readonly svc: PaymentMethodService) {}

  @HttpCode(200)
  @Post(':id/payment-method')
  change(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ChangeMethodDto) {
    return this.svc.change(user.id, id, dto.payment_method);
  }

  @HttpCode(200)
  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancel(user.id, id);
  }
}
