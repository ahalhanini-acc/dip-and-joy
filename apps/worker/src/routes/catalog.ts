import type { Database } from '@dj/db';
import {
  cartTypes,
  packageVersionItems,
  packageVersions,
  packages,
  productCategories,
  products,
  recipeVersionItems,
  recipeVersions,
  recipes,
  taxRates,
  unitConversions,
  units,
} from '@dj/db';
import {
  categoryInputSchema,
  conversionInputSchema,
  hasPermission,
  packageInputSchema,
  packageVersionInputSchema,
  productInputSchema,
  recipeInputSchema,
  recipeVersionInputSchema,
  taxRateInputSchema,
  unitInputSchema,
} from '@dj/shared';
import { and, asc, desc, eq, ilike, isNull, max, ne, or, type SQL } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { audit } from '../lib/audit';
import { ApiError, notFound, parseJson, parseValue, uuidParam } from '../lib/errors';
import { perm, route } from '../lib/registry';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Product cost is only visible with products.view_cost (spec §7: restrict costs/margins). */
function productDto(p: typeof products.$inferSelect, c: Context<AppEnv>) {
  const showCost = hasPermission(c.get('auth').actor, 'products.view_cost');
  return { ...p, standardCost: showCost ? p.standardCost : null, costHidden: !showCost };
}

async function audited<T>(c: Context<AppEnv>, action: string, entityType: string, fn: (tx: Tx) => Promise<T & { id?: string }>, meta?: unknown): Promise<T> {
  return c.get('db').transaction(async (tx) => {
    const r = await fn(tx);
    await audit(c, { action, entityType, entityId: (r as { id?: string }).id ?? null, metadata: meta }, tx);
    return r;
  });
}

export function registerCatalogRoutes(app: Hono<AppEnv>) {
  // ───────────── Units & conversions ─────────────
  route(app, 'GET', '/api/units', perm('products.view'), async (c) => {
    const db = c.get('db');
    const u = await db.select().from(units).orderBy(asc(units.dimension), asc(units.code));
    const conv = await db.select().from(unitConversions).orderBy(asc(unitConversions.createdAt));
    return c.json({ units: u, conversions: conv });
  });
  route(app, 'POST', '/api/units', perm('products.manage'), async (c) => {
    const input = await parseJson(c, unitInputSchema);
    const row = await audited(c, 'unit.created', 'unit', async (tx) => (await tx.insert(units).values(input).returning())[0]!, { code: input.code });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/unit-conversions', perm('products.manage'), async (c) => {
    const input = await parseJson(c, conversionInputSchema);
    if (input.fromUnitId === input.toUnitId || Number(input.factor) <= 0) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'factor', code: 'invalid' }]);
    const row = await audited(c, 'unit_conversion.created', 'unit_conversion', async (tx) => (await tx.insert(unitConversions).values({ ...input, productId: input.productId ?? null }).returning())[0]!, input);
    return c.json({ item: row }, 201);
  });

  // ───────────── Categories ─────────────
  route(app, 'GET', '/api/product-categories', perm('products.view'), async (c) => {
    const rows = await c.get('db').select().from(productCategories).where(isNull(productCategories.deletedAt)).orderBy(asc(productCategories.sortOrder));
    return c.json({ items: rows });
  });
  route(app, 'POST', '/api/product-categories', perm('products.manage'), async (c) => {
    const input = await parseJson(c, categoryInputSchema);
    const row = await audited(c, 'product_category.created', 'product_category', async (tx) => (await tx.insert(productCategories).values(input).returning())[0]!, { code: input.code });
    return c.json({ item: row }, 201);
  });
  route(app, 'PATCH', '/api/product-categories/:id', perm('products.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, categoryInputSchema.partial());
    const row = await audited(c, 'product_category.updated', 'product_category', async (tx) => {
      const [r] = await tx.update(productCategories).set(input).where(and(eq(productCategories.id, id), isNull(productCategories.deletedAt))).returning();
      if (!r) throw notFound();
      return r;
    });
    return c.json({ item: row });
  });

  // ───────────── Tax rates ─────────────
  route(app, 'GET', '/api/tax-rates', perm('quotations.view'), async (c) => {
    const rows = await c.get('db').select().from(taxRates).orderBy(desc(taxRates.isDefault), asc(taxRates.code));
    return c.json({ items: rows });
  });
  route(app, 'POST', '/api/tax-rates', perm('pricing.taxes.manage'), async (c) => {
    const input = await parseJson(c, taxRateInputSchema);
    const row = await audited(c, 'tax_rate.created', 'tax_rate', async (tx) => {
      if (input.isDefault) await tx.update(taxRates).set({ isDefault: false });
      return (await tx.insert(taxRates).values(input).returning())[0]!;
    }, { code: input.code, ratePercent: input.ratePercent });
    return c.json({ item: row }, 201);
  });
  route(app, 'PATCH', '/api/tax-rates/:id', perm('pricing.taxes.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, taxRateInputSchema.partial());
    const row = await audited(c, 'tax_rate.updated', 'tax_rate', async (tx) => {
      if (input.isDefault) await tx.update(taxRates).set({ isDefault: false }).where(ne(taxRates.id, id));
      const [r] = await tx.update(taxRates).set(input).where(eq(taxRates.id, id)).returning();
      if (!r) throw notFound();
      return r;
    }, input);
    return c.json({ item: row });
  });

  // ───────────── Products ─────────────
  route(app, 'GET', '/api/products', perm('products.view'), async (c) => {
    const q = parseValue(z.object({ search: z.string().trim().max(100).optional(), categoryId: z.uuid().optional(), active: z.enum(['true', 'false']).optional() }), c.req.query());
    const conds: SQL[] = [isNull(products.deletedAt)];
    if (q.categoryId) conds.push(eq(products.categoryId, q.categoryId));
    if (q.active) conds.push(eq(products.isActive, q.active === 'true'));
    if (q.search) {
      const t = `%${q.search.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
      conds.push(or(ilike(products.nameAr, t), ilike(products.nameEn, t), ilike(products.sku, t))!);
    }
    const rows = await c.get('db').select().from(products).where(and(...conds)).orderBy(asc(products.sku)).limit(500);
    return c.json({ items: rows.map((p) => productDto(p, c)) });
  });
  route(app, 'POST', '/api/products', perm('products.manage'), async (c) => {
    const input = await parseJson(c, productInputSchema);
    const db = c.get('db');
    const [cat] = await db.select({ id: productCategories.id }).from(productCategories).where(eq(productCategories.id, input.categoryId));
    if (!cat) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'categoryId', code: 'unknown' }]);
    const row = await audited(c, 'product.created', 'product', async (tx) => (await tx.insert(products).values({ ...input, createdBy: c.get('auth').user.id }).returning())[0]!, { sku: input.sku });
    return c.json({ item: productDto(row, c) }, 201);
  });
  route(app, 'PATCH', '/api/products/:id', perm('products.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, productInputSchema.partial());
    const row = await audited(c, 'product.updated', 'product', async (tx) => {
      const [before] = await tx.select().from(products).where(and(eq(products.id, id), isNull(products.deletedAt)));
      if (!before) throw notFound();
      const [r] = await tx.update(products).set(input).where(eq(products.id, id)).returning();
      return r!;
    }, { changed: Object.keys(input) });
    return c.json({ item: productDto(row, c) });
  });

  // ───────────── Recipes (versioned) ─────────────
  route(app, 'GET', '/api/recipes', perm('recipes.view'), async (c) => {
    const db = c.get('db');
    const rows = await db.select().from(recipes).where(isNull(recipes.deletedAt)).orderBy(asc(recipes.code));
    const versions = await db.select({ recipeId: recipeVersions.recipeId, id: recipeVersions.id, version: recipeVersions.version, status: recipeVersions.status }).from(recipeVersions);
    return c.json({ items: rows.map((r) => ({ ...r, versions: versions.filter((v) => v.recipeId === r.id).sort((a, b) => b.version - a.version) })) });
  });
  route(app, 'GET', '/api/recipes/:id', perm('recipes.view'), async (c) => {
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    const [r] = await db.select().from(recipes).where(and(eq(recipes.id, id), isNull(recipes.deletedAt)));
    if (!r) throw notFound();
    const versions = await db.select().from(recipeVersions).where(eq(recipeVersions.recipeId, id)).orderBy(desc(recipeVersions.version));
    const items = versions.length ? await db.select().from(recipeVersionItems).where(or(...versions.map((v) => eq(recipeVersionItems.recipeVersionId, v.id)))).orderBy(asc(recipeVersionItems.sortOrder)) : [];
    return c.json({ recipe: r, versions: versions.map((v) => ({ ...v, items: items.filter((i) => i.recipeVersionId === v.id) })) });
  });
  route(app, 'POST', '/api/recipes', perm('recipes.manage'), async (c) => {
    const input = await parseJson(c, recipeInputSchema.extend({ version: recipeVersionInputSchema }));
    const row = await audited(c, 'recipe.created', 'recipe', async (tx) => {
      const [r] = await tx.insert(recipes).values({ code: input.code, nameAr: input.nameAr, nameEn: input.nameEn, cartTypeId: input.cartTypeId ?? null }).returning();
      await insertRecipeVersion(c, tx, r!.id, 1, input.version);
      return r!;
    }, { code: input.code });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/recipes/:id/versions', perm('recipes.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, recipeVersionInputSchema);
    const row = await audited(c, 'recipe.version_created', 'recipe', async (tx) => {
      const [r] = await tx.select().from(recipes).where(and(eq(recipes.id, id), isNull(recipes.deletedAt)));
      if (!r) throw notFound();
      const [{ n }] = (await tx.select({ n: max(recipeVersions.version) }).from(recipeVersions).where(eq(recipeVersions.recipeId, id))) as [{ n: number | null }];
      const v = await insertRecipeVersion(c, tx, id, (n ?? 0) + 1, input);
      return { ...v, id };
    });
    return c.json({ item: row }, 201);
  });
  route(app, 'PUT', '/api/recipe-versions/:id', perm('recipes.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, recipeVersionInputSchema);
    await audited(c, 'recipe.version_updated', 'recipe_version', async (tx) => {
      const [v] = await tx.select().from(recipeVersions).where(eq(recipeVersions.id, id)).for('update');
      if (!v) throw notFound();
      // Active/retired versions are immutable: confirmed orders reference them (spec §14).
      if (v.status !== 'draft') throw new ApiError(409, 'VERSION_NOT_EDITABLE', { status: v.status });
      await tx.update(recipeVersions).set({ yieldBasis: input.yieldBasis, yieldQuantity: input.yieldQuantity, prepAllowancePercent: input.prepAllowancePercent, notes: input.notes ?? null }).where(eq(recipeVersions.id, id));
      await tx.delete(recipeVersionItems).where(eq(recipeVersionItems.recipeVersionId, id));
      await tx.insert(recipeVersionItems).values(input.items.map((i, idx) => ({ recipeVersionId: id, productId: i.productId, quantity: i.quantity, unitId: i.unitId, notes: i.notes ?? null, sortOrder: idx })));
      return { id };
    });
    return c.json({ ok: true });
  });
  route(app, 'POST', '/api/recipe-versions/:id/activate', perm('recipes.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    await audited(c, 'recipe.version_activated', 'recipe_version', async (tx) => {
      const [v] = await tx.select().from(recipeVersions).where(eq(recipeVersions.id, id)).for('update');
      if (!v) throw notFound();
      if (v.status !== 'draft') throw new ApiError(409, 'VERSION_NOT_EDITABLE', { status: v.status });
      await tx.update(recipeVersions).set({ status: 'retired' }).where(and(eq(recipeVersions.recipeId, v.recipeId), eq(recipeVersions.status, 'active')));
      await tx.update(recipeVersions).set({ status: 'active', effectiveFrom: new Date() }).where(eq(recipeVersions.id, id));
      return { id };
    });
    return c.json({ ok: true });
  });

  // ───────────── Packages (versioned) ─────────────
  route(app, 'GET', '/api/packages', perm('packages.view'), async (c) => {
    const db = c.get('db');
    const rows = await db.select({ p: packages, typeAr: cartTypes.nameAr, typeEn: cartTypes.nameEn }).from(packages).leftJoin(cartTypes, eq(cartTypes.id, packages.cartTypeId)).where(isNull(packages.deletedAt)).orderBy(asc(packages.sortOrder));
    const versions = await db.select().from(packageVersions).orderBy(desc(packageVersions.version));
    return c.json({ items: rows.map((r) => ({ ...r.p, cartType: r.p.cartTypeId ? { nameAr: r.typeAr, nameEn: r.typeEn } : null, versions: versions.filter((v) => v.packageId === r.p.id), activeVersion: versions.find((v) => v.packageId === r.p.id && v.status === 'active') ?? null })) });
  });
  route(app, 'GET', '/api/packages/:id', perm('packages.view'), async (c) => {
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    const [p] = await db.select().from(packages).where(and(eq(packages.id, id), isNull(packages.deletedAt)));
    if (!p) throw notFound();
    const versions = await db.select().from(packageVersions).where(eq(packageVersions.packageId, id)).orderBy(desc(packageVersions.version));
    const items = versions.length ? await db.select().from(packageVersionItems).where(or(...versions.map((v) => eq(packageVersionItems.packageVersionId, v.id)))).orderBy(asc(packageVersionItems.sortOrder)) : [];
    return c.json({ package: p, versions: versions.map((v) => ({ ...v, items: items.filter((i) => i.packageVersionId === v.id) })) });
  });
  route(app, 'POST', '/api/packages', perm('packages.manage'), async (c) => {
    const input = await parseJson(c, packageInputSchema.extend({ version: packageVersionInputSchema }));
    const { version, ...pkg } = input;
    const row = await audited(c, 'package.created', 'package', async (tx) => {
      const [p] = await tx.insert(packages).values({ ...pkg, cartTypeId: pkg.cartTypeId ?? null }).returning();
      await insertPackageVersion(c, tx, p!.id, 1, version);
      return p!;
    }, { code: pkg.code });
    return c.json({ item: row }, 201);
  });
  route(app, 'PATCH', '/api/packages/:id', perm('packages.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, packageInputSchema.partial().extend({ isActive: z.boolean().optional() }));
    const row = await audited(c, 'package.updated', 'package', async (tx) => {
      const [r] = await tx.update(packages).set(input).where(and(eq(packages.id, id), isNull(packages.deletedAt))).returning();
      if (!r) throw notFound();
      return r;
    }, { changed: Object.keys(input) });
    return c.json({ item: row });
  });
  route(app, 'POST', '/api/packages/:id/versions', perm('packages.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, packageVersionInputSchema);
    const row = await audited(c, 'package.version_created', 'package', async (tx) => {
      const [p] = await tx.select().from(packages).where(and(eq(packages.id, id), isNull(packages.deletedAt)));
      if (!p) throw notFound();
      const [{ n }] = (await tx.select({ n: max(packageVersions.version) }).from(packageVersions).where(eq(packageVersions.packageId, id))) as [{ n: number | null }];
      const v = await insertPackageVersion(c, tx, id, (n ?? 0) + 1, input);
      return { ...v, id };
    });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/package-versions/:id/activate', perm('packages.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    await audited(c, 'package.version_activated', 'package_version', async (tx) => {
      const [v] = await tx.select().from(packageVersions).where(eq(packageVersions.id, id)).for('update');
      if (!v) throw notFound();
      if (v.status !== 'draft') throw new ApiError(409, 'VERSION_NOT_EDITABLE', { status: v.status });
      await tx.update(packageVersions).set({ status: 'retired' }).where(and(eq(packageVersions.packageId, v.packageId), eq(packageVersions.status, 'active')));
      await tx.update(packageVersions).set({ status: 'active', effectiveFrom: new Date() }).where(eq(packageVersions.id, id));
      return { id };
    });
    return c.json({ ok: true });
  });
}

async function insertRecipeVersion(c: Context<AppEnv>, tx: Tx, recipeId: string, version: number, input: z.infer<typeof recipeVersionInputSchema>) {
  const [v] = await tx
    .insert(recipeVersions)
    .values({ recipeId, version, status: 'draft', yieldBasis: input.yieldBasis, yieldQuantity: input.yieldQuantity, prepAllowancePercent: input.prepAllowancePercent, notes: input.notes ?? null, createdBy: c.get('auth').user.id })
    .returning();
  await tx.insert(recipeVersionItems).values(input.items.map((i, idx) => ({ recipeVersionId: v!.id, productId: i.productId, quantity: i.quantity, unitId: i.unitId, notes: i.notes ?? null, sortOrder: idx })));
  return { versionId: v!.id, version };
}

async function insertPackageVersion(c: Context<AppEnv>, tx: Tx, packageId: string, version: number, input: z.infer<typeof packageVersionInputSchema>) {
  const [v] = await tx
    .insert(packageVersions)
    .values({ packageId, version, status: 'draft', pricingMethod: input.pricingMethod, minGuests: input.minGuests ?? null, maxGuests: input.maxGuests ?? null, durationMinutes: input.durationMinutes, staffCount: input.staffCount, price: input.price ?? null, pricePerGuest: input.pricePerGuest ?? null, pricesIncludeTax: input.pricesIncludeTax, createdBy: c.get('auth').user.id })
    .returning();
  if (input.items.length) {
    await tx.insert(packageVersionItems).values(input.items.map((i, idx) => ({ packageVersionId: v!.id, productId: i.productId ?? null, recipeVersionId: i.recipeVersionId ?? null, quantity: i.quantity, unitId: i.unitId ?? null, quantityBasis: i.quantityBasis, isOptional: i.isOptional, sortOrder: idx })));
  }
  return { versionId: v!.id, version };
}
