import { Module } from '@nestjs/common';
import { BankDetailsController, CustomerPaymentsController, PaymentReturnController, PaystackWebhookController, StaffPaymentsController } from './payments.controller.js';
import { PaymentMethodController, PaymentMethodService } from './payment-method.js';
import { PaymentsService } from './payments.service.js';
import { PaystackClient } from './paystack.client.js';

@Module({
  controllers: [PaymentMethodController, BankDetailsController, CustomerPaymentsController, StaffPaymentsController, PaystackWebhookController, PaymentReturnController],
  providers: [PaymentMethodService, PaymentsService, PaystackClient],
  exports: [PaymentsService],
})
export class PaymentsModule {}
