-- Unpaid orders can now be cancelled.
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'cancelled';
