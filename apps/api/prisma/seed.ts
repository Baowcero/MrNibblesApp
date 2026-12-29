// prisma/seed.ts  (run with: npx prisma db seed)
// Loads roles, products, areas, raw materials and known customers (including area names that are
// also business names) as 'unclaimed' records. Customers sign up themselves, pick their business, and staff approve.
import { PrismaClient, RoleCode } from '@prisma/client';
import argon2 from 'argon2';
import data from './seed-data.json' with { type: 'json' };

const prisma = new PrismaClient();

async function main() {
  for (const code of Object.values(RoleCode)) {
    await prisma.role.upsert({ where: { code }, update: {}, create: { code } });
  }

  // One price for all customers.
  for (const p of [
    { code: 'sliced', name: 'Sliced bread' },
    { code: 'unsliced', name: 'Unsliced bread' },
  ]) {
    await prisma.product.upsert({
      where: { code: p.code },
      update: {},
      create: p,
    });
  }

  // ₦1,000 per loaf for both products (confirmed by the client). Prices are kobo.
  for (const code of ['sliced', 'unsliced']) {
    const product = await prisma.product.findUniqueOrThrow({ where: { code } });
    if (
      (await prisma.productPrice.count({
        where: { productId: product.id },
      })) === 0
    ) {
      await prisma.productPrice.create({
        data: {
          productId: product.id,
          unitPriceKobo: 100_000n,
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        },
      });
    }
  }

  for (const name of data.areas) {
    await prisma.area.upsert({ where: { name }, update: {}, create: { name } });
  }

  // Units are not confirmed yet: 'unit' is a placeholder until the store keeper confirms.
  for (const m of data.rawMaterials) {
    await prisma.rawMaterial.upsert({
      where: { name: m.name },
      update: {},
      create: { name: m.name, unit: m.unit ?? 'unit' },
    });
  }

  // Pre-loaded customers (including area names that double as business names) have no user yet.
  // They claim their record at sign-up. Compare case-insensitively and ignore extra spaces.
  const nameKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  const existingCustomers = await prisma.customer.findMany({ select: { businessName: true } });
  const existingKeys = new Set(existingCustomers.map((c) => nameKey(c.businessName)));
  const preloadNames = [...data.customers.map((c) => c.businessName), ...data.areas];
  for (const raw of preloadNames) {
    const businessName = raw.trim().replace(/\s+/g, ' ');
    const key = nameKey(businessName);
    if (!businessName || existingKeys.has(key)) continue;
    await prisma.customer.create({
      data: {
        businessName,
        status: 'unclaimed',
        source: 'import',
      },
    });
    existingKeys.add(key);
  }

  // First CEO account so someone can approve customers. Set SEED_CEO_PHONE and SEED_CEO_PASSWORD
  // in apps/api/.env (phone as +234XXXXXXXXXX). The CEO must choose a new password on first login.
  const ceoPhone = process.env.SEED_CEO_PHONE;
  const ceoPassword = process.env.SEED_CEO_PASSWORD;
  if (ceoPhone && ceoPassword) {
    const ceoRole = await prisma.role.findUniqueOrThrow({
      where: { code: 'ceo' },
    });
    const existing = await prisma.user.findUnique({
      where: { phone: ceoPhone },
    });
    if (!existing) {
      await prisma.user.create({
        data: {
          phone: ceoPhone,
          passwordHash: await argon2.hash(ceoPassword),
          fullName: process.env.SEED_CEO_NAME ?? 'CEO',
          mustChangePassword: true,
          roles: { create: { roleId: ceoRole.id } },
        },
      });
    }
  } else {
    console.log(
      'SEED_CEO_PHONE / SEED_CEO_PASSWORD not set: no staff account created.',
    );
  }

  if ((await prisma.bookingSetting.count()) === 0) {
    await prisma.bookingSetting.create({
      data: { effectiveFrom: new Date('2026-01-01T00:00:00Z') },
    });
  }
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
