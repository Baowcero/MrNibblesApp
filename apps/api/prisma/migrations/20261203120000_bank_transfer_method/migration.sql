-- Customers can pay by bank transfer; accounts confirm it by hand.
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'bank_transfer';
