-- Production run batches and distributor bread dispatch/return ledger (append-only).

CREATE TYPE "DistributorBreadMovementType" AS ENUM ('dispatched', 'returned');

CREATE TABLE "production_run_batches" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "run_id" UUID NOT NULL,
  "batch_no" INTEGER NOT NULL,
  "note" TEXT,
  "recorded_by" UUID NOT NULL,
  "recorded_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "production_run_batches_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "production_run_batches_batch_no_pos" CHECK ("batch_no" > 0),
  CONSTRAINT "production_run_batches_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "production_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "production_run_batches_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "production_run_batches_run_id_batch_no_key" ON "production_run_batches"("run_id", "batch_no");
CREATE INDEX "production_run_batches_run_id_batch_no_idx" ON "production_run_batches"("run_id", "batch_no");

CREATE TABLE "production_run_batch_items" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "batch_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "quantity" INTEGER NOT NULL,

  CONSTRAINT "production_run_batch_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "production_run_batch_items_qty_pos" CHECK ("quantity" > 0),
  CONSTRAINT "production_run_batch_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "production_run_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "production_run_batch_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "production_run_batch_items_batch_id_product_id_key" ON "production_run_batch_items"("batch_id", "product_id");

CREATE TABLE "distributor_bread_movements" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "dispatch_date" DATE NOT NULL,
  "distributor_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "movement_type" "DistributorBreadMovementType" NOT NULL,
  "quantity" INTEGER NOT NULL,
  "note" TEXT,
  "recorded_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "distributor_bread_movements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "distributor_bread_movements_qty_pos" CHECK ("quantity" > 0),
  CONSTRAINT "distributor_bread_movements_distributor_id_fkey" FOREIGN KEY ("distributor_id") REFERENCES "distributors"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "distributor_bread_movements_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "distributor_bread_movements_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "distributor_bread_movements_dispatch_date_distributor_id_idx" ON "distributor_bread_movements"("dispatch_date", "distributor_id");
CREATE INDEX "distributor_bread_movements_dispatch_date_product_id_idx" ON "distributor_bread_movements"("dispatch_date", "product_id");

CREATE TRIGGER distributor_bread_movements_append_only BEFORE UPDATE OR DELETE ON distributor_bread_movements
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
