/**
 * Idempotent synchronisation of code-defined reference data into the database:
 * permission catalog, system role templates and default settings. Safe to run repeatedly.
 * NEVER removes keys or role grants (admins own role permissions after first creation).
 */
import {
  PERMISSION_CATALOG_VERSION,
  PERMISSIONS,
  ROLE_TEMPLATES,
  defaultSettings,
  expandTemplate,
} from '@dj/shared';
import { eq, inArray, sql } from 'drizzle-orm';
import { seedAccountingDefaults } from './accounting-defaults';
import type { Database } from './client';
import { businessSettings, inventoryLocations, permissionCatalogVersions, permissions, productCategories, rolePermissions, roles, unitConversions, units } from './schema';

export class CatalogShrinkError extends Error {}

export async function syncPermissionCatalog(db: Database): Promise<{ added: string[]; total: number }> {
  return db.transaction(async (tx) => {
    const existing = new Set((await tx.select({ key: permissions.key }).from(permissions)).map((r) => r.key));
    const codeKeys = new Set<string>(PERMISSIONS.map((p) => p.key));
    const missingFromCode = [...existing].filter((k) => !codeKeys.has(k));
    if (missingFromCode.length) {
      throw new CatalogShrinkError(
        `Permission keys exist in the database but not in the catalog (keys must never be removed; mark deprecated instead): ${missingFromCode.join(', ')}`,
      );
    }
    const added: string[] = [];
    for (const p of PERMISSIONS) {
      const def = p as (typeof PERMISSIONS)[number] & { sensitive?: boolean; deprecated?: boolean };
      if (!existing.has(p.key)) added.push(p.key);
      await tx
        .insert(permissions)
        .values({
          key: p.key,
          module: p.module,
          phase: p.phase,
          nameAr: p.ar,
          nameEn: p.en,
          isSensitive: def.sensitive ?? false,
          firstCatalogVersion: PERMISSION_CATALOG_VERSION,
          deprecatedAt: def.deprecated ? new Date() : null,
        })
        .onConflictDoUpdate({
          target: permissions.key,
          set: {
            module: p.module,
            phase: p.phase,
            nameAr: p.ar,
            nameEn: p.en,
            isSensitive: def.sensitive ?? false,
            deprecatedAt: def.deprecated ? sql`coalesce(${permissions.deprecatedAt}, now())` : null,
            updatedAt: new Date(),
          },
        });
    }
    const keys = PERMISSIONS.map((p) => p.key).sort();
    const [recorded] = await tx
      .select()
      .from(permissionCatalogVersions)
      .where(eq(permissionCatalogVersions.version, PERMISSION_CATALOG_VERSION));
    if (!recorded) {
      await tx.insert(permissionCatalogVersions).values({ version: PERMISSION_CATALOG_VERSION, keyCount: keys.length, keys });
    } else if (JSON.stringify([...recorded.keys].sort()) !== JSON.stringify(keys)) {
      throw new CatalogShrinkError(
        `Catalog keys changed but PERMISSION_CATALOG_VERSION (${PERMISSION_CATALOG_VERSION}) was not bumped.`,
      );
    }
    return { added, total: keys.length };
  });
}

export async function syncSystemRoles(db: Database, newlyAddedKeys: readonly string[]): Promise<{ created: string[] }> {
  return db.transaction(async (tx) => {
    const created: string[] = [];
    for (const t of ROLE_TEMPLATES) {
      const [existing] = await tx.select().from(roles).where(eq(roles.key, t.key));
      const templateKeys = t.wildcard ? [] : expandTemplate(t);
      let roleId: string;
      let keysToGrant: string[];
      if (!existing) {
        const [row] = await tx
          .insert(roles)
          .values({
            key: t.key,
            nameAr: t.ar,
            nameEn: t.en,
            descriptionAr: t.descriptionAr,
            descriptionEn: t.descriptionEn,
            tier: t.tier,
            isWildcard: t.wildcard,
            isSystem: true,
            sortOrder: t.sortOrder,
          })
          .returning({ id: roles.id });
        roleId = row!.id;
        keysToGrant = templateKeys;
        created.push(t.key);
      } else {
        roleId = existing.id;
        // Only grant catalog keys that are NEW in this sync; never re-add keys an admin removed.
        const added = new Set(newlyAddedKeys);
        keysToGrant = templateKeys.filter((k) => added.has(k));
      }
      if (keysToGrant.length) {
        await tx
          .insert(rolePermissions)
          .values(keysToGrant.map((k) => ({ roleId, permissionKey: k })))
          .onConflictDoNothing();
      }
    }
    return { created };
  });
}

export async function seedDefaultSettings(db: Database): Promise<number> {
  const defaults = defaultSettings();
  const rows = Object.entries(defaults).map(([key, value]) => ({ key, value: value as unknown }));
  const inserted = await db.insert(businessSettings).values(rows).onConflictDoNothing().returning({ key: businessSettings.key });
  return inserted.length;
}

/**
 * Generic measurement units, standard conversions and the example product categories named in spec §14.
 * Reference data (editable/deactivatable by admins), inserted only if missing — never business data.
 */
const DEFAULT_UNITS = [
  { code: 'g', nameAr: 'غرام', nameEn: 'Gram', dimension: 'mass' },
  { code: 'kg', nameAr: 'كيلوغرام', nameEn: 'Kilogram', dimension: 'mass' },
  { code: 'ml', nameAr: 'ملّيلتر', nameEn: 'Millilitre', dimension: 'volume' },
  { code: 'l', nameAr: 'لتر', nameEn: 'Litre', dimension: 'volume' },
  { code: 'pc', nameAr: 'قطعة', nameEn: 'Piece', dimension: 'count' },
  { code: 'pack', nameAr: 'عبوة', nameEn: 'Pack', dimension: 'count' },
  { code: 'box', nameAr: 'صندوق', nameEn: 'Box', dimension: 'count' },
  { code: 'hour', nameAr: 'ساعة', nameEn: 'Hour', dimension: 'time' },
] as const;
const DEFAULT_CONVERSIONS = [
  ['kg', 'g', '1000'],
  ['l', 'ml', '1000'],
] as const;
const DEFAULT_CATEGORIES = [
  ['chocolate', 'شوكولاتة', 'Chocolate'],
  ['fruits', 'فواكه', 'Fruits'],
  ['marshmallows', 'مارشميلو', 'Marshmallows'],
  ['toppings', 'إضافات وتزيين', 'Toppings'],
  ['consumables', 'مستهلكات', 'Consumables'],
  ['packaging', 'تغليف', 'Packaging'],
  ['equipment', 'معدات', 'Equipment'],
  ['services', 'خدمات إضافية', 'Additional services'],
] as const;

export async function seedCatalogDefaults(db: Database) {
  await db.insert(units).values(DEFAULT_UNITS.map((u) => ({ ...u }))).onConflictDoNothing();
  const all = await db.select({ id: units.id, code: units.code }).from(units);
  const id = (code: string) => all.find((u) => u.code === code)?.id;
  for (const [from, to, factor] of DEFAULT_CONVERSIONS) {
    const [f, t] = [id(from), id(to)];
    if (f && t) await db.insert(unitConversions).values({ fromUnitId: f, toUnitId: t, factor }).onConflictDoNothing();
  }
  await db
    .insert(productCategories)
    .values(DEFAULT_CATEGORIES.map(([code, nameAr, nameEn], i) => ({ code, nameAr, nameEn, sortOrder: (i + 1) * 10 })))
    .onConflictDoNothing();
  // One central warehouse initially (spec §17) + a quarantine area. Event custody locations are created per order.
  await db
    .insert(inventoryLocations)
    .values([
      { code: 'MAIN', nameAr: 'المستودع الرئيسي', nameEn: 'Main warehouse', locationType: 'warehouse' as const },
      { code: 'QUAR', nameAr: 'منطقة الحجر', nameEn: 'Quarantine', locationType: 'quarantine' as const },
    ])
    .onConflictDoNothing();
}

/** Full reference-data sync used by `npm run db:seed` and by tests. Contains NO fake business data. */
export async function syncReferenceData(db: Database) {
  const catalog = await syncPermissionCatalog(db);
  const rolesResult = await syncSystemRoles(db, catalog.added);
  const settingsInserted = await seedDefaultSettings(db);
  await seedCatalogDefaults(db);
  await seedAccountingDefaults(db);
  return { ...catalog, rolesCreated: rolesResult.created, settingsInserted };
}

export async function roleIdsByKey(db: Database, keys: string[]): Promise<Record<string, string>> {
  const rows = await db.select({ id: roles.id, key: roles.key }).from(roles).where(inArray(roles.key, keys));
  return Object.fromEntries(rows.map((r) => [r.key, r.id]));
}
