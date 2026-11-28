import { eq } from 'drizzle-orm';
import type { Database } from './client';
import { accounts, cashBankAccounts, paymentMethods } from './schema';

type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
interface Seed { code: string; ar: string; en: string; type: AccountType; parent?: string; key?: string; header?: boolean }

/**
 * Default chart of accounts (editable). Posting rules reference accounts by `system_key`, never by code.
 * To be reviewed by a qualified Jordanian accountant before production (spec §24).
 */
export const DEFAULT_ACCOUNTS: Seed[] = [
  { code: '1000', ar: 'الأصول', en: 'Assets', type: 'asset', header: true },
  { code: '1100', ar: 'النقد والبنوك', en: 'Cash & banks', type: 'asset', parent: '1000', header: true },
  { code: '1110', ar: 'الصندوق', en: 'Cash on hand', type: 'asset', parent: '1100', key: 'cash' },
  { code: '1120', ar: 'البنك', en: 'Bank', type: 'asset', parent: '1100', key: 'bank' },
  { code: '1200', ar: 'ذمم العملاء', en: 'Accounts receivable', type: 'asset', parent: '1000', key: 'accounts_receivable' },
  { code: '1300', ar: 'المخزون', en: 'Inventory', type: 'asset', parent: '1000', key: 'inventory' },
  { code: '1310', ar: 'مخزون في عهدة المناسبات', en: 'Inventory in event custody', type: 'asset', parent: '1000', key: 'event_custody' },
  { code: '1400', ar: 'ضريبة المدخلات', en: 'Input tax receivable', type: 'asset', parent: '1000', key: 'input_tax' },
  { code: '1450', ar: 'سلف الموظفين', en: 'Employee advances', type: 'asset', parent: '1000', key: 'employee_advances' },
  { code: '1500', ar: 'الأصول الثابتة', en: 'Fixed assets', type: 'asset', parent: '1000', key: 'fixed_assets' },
  { code: '1590', ar: 'مجمع الإهلاك', en: 'Accumulated depreciation', type: 'asset', parent: '1000', key: 'accumulated_depreciation' },
  { code: '2000', ar: 'الالتزامات', en: 'Liabilities', type: 'liability', header: true },
  { code: '2100', ar: 'ذمم الموردين', en: 'Accounts payable', type: 'liability', parent: '2000', key: 'accounts_payable' },
  { code: '2150', ar: 'بضاعة مستلمة غير مفوترة', en: 'Goods received not invoiced', type: 'liability', parent: '2000', key: 'grni' },
  { code: '2200', ar: 'دفعات مقدمة من العملاء', en: 'Customer advances (deposits)', type: 'liability', parent: '2000', key: 'customer_deposits' },
  { code: '2300', ar: 'ضريبة المبيعات المستحقة', en: 'Output tax payable', type: 'liability', parent: '2000', key: 'tax_payable' },
  { code: '2400', ar: 'رواتب مستحقة', en: 'Payroll liabilities', type: 'liability', parent: '2000', key: 'payroll_liabilities' },
  { code: '2500', ar: 'مصاريف مستحقة', en: 'Accrued expenses', type: 'liability', parent: '2000', key: 'accrued_expenses' },
  { code: '3000', ar: 'حقوق الملكية', en: 'Equity', type: 'equity', header: true },
  { code: '3100', ar: 'رأس المال', en: "Owner's capital", type: 'equity', parent: '3000', key: 'owner_capital' },
  { code: '3200', ar: 'أرباح مدورة', en: 'Retained earnings', type: 'equity', parent: '3000', key: 'retained_earnings' },
  { code: '3300', ar: 'أرصدة افتتاحية', en: 'Opening balance equity', type: 'equity', parent: '3000', key: 'opening_balance_equity' },
  { code: '4000', ar: 'الإيرادات', en: 'Revenue', type: 'revenue', header: true },
  { code: '4100', ar: 'إيرادات المناسبات', en: 'Event revenue', type: 'revenue', parent: '4000', key: 'event_revenue' },
  { code: '4900', ar: 'إيرادات أخرى', en: 'Other income', type: 'revenue', parent: '4000', key: 'other_revenue' },
  { code: '4950', ar: 'أرباح بيع أصول', en: 'Gain on asset disposal', type: 'revenue', parent: '4000', key: 'asset_disposal_gain' },
  { code: '5000', ar: 'تكلفة الخدمة', en: 'Cost of service', type: 'expense', header: true },
  { code: '5100', ar: 'تكلفة المواد المستهلكة', en: 'Cost of materials consumed', type: 'expense', parent: '5000', key: 'cogs' },
  { code: '5200', ar: 'الهدر والتالف والمفقود', en: 'Waste, damage & missing', type: 'expense', parent: '5000', key: 'waste_expense' },
  { code: '5300', ar: 'فروقات المخزون', en: 'Inventory adjustments', type: 'expense', parent: '5000', key: 'inventory_adjustment' },
  { code: '5400', ar: 'مصاريف الشراء والشحن', en: 'Purchase & freight costs', type: 'expense', parent: '5000', key: 'purchase_expenses' },
  { code: '6000', ar: 'المصاريف التشغيلية', en: 'Operating expenses', type: 'expense', header: true },
  { code: '6100', ar: 'الرواتب والأجور', en: 'Salaries & wages', type: 'expense', parent: '6000', key: 'salaries_expense' },
  { code: '6200', ar: 'مصروف الإهلاك', en: 'Depreciation expense', type: 'expense', parent: '6000', key: 'depreciation_expense' },
  { code: '6300', ar: 'ديون معدومة', en: 'Bad debt expense', type: 'expense', parent: '6000', key: 'bad_debt_expense' },
  { code: '6400', ar: 'الصيانة والإصلاح', en: 'Maintenance & repairs', type: 'expense', parent: '6000', key: 'maintenance_expense' },
  { code: '6500', ar: 'النقل والمحروقات', en: 'Transport & fuel', type: 'expense', parent: '6000', key: 'transport_expense' },
  { code: '6600', ar: 'خسائر بيع أصول', en: 'Loss on asset disposal', type: 'expense', parent: '6000', key: 'asset_disposal_loss' },
  { code: '6900', ar: 'مصاريف عامة', en: 'General expenses', type: 'expense', parent: '6000', key: 'general_expense' },
];

export async function seedAccountingDefaults(db: Database) {
  for (const a of DEFAULT_ACCOUNTS) {
    const parentId = a.parent ? (await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.code, a.parent)))[0]?.id ?? null : null;
    await db.insert(accounts).values({ code: a.code, nameAr: a.ar, nameEn: a.en, accountType: a.type, parentId, isPostable: !a.header, systemKey: a.key ?? null }).onConflictDoNothing();
  }
  const byKey = async (key: string) => (await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.systemKey, key)))[0]?.id;
  const cash = await byKey('cash');
  const bank = await byKey('bank');
  if (cash) await db.insert(cashBankAccounts).values({ code: 'CASH', kind: 'cash', nameAr: 'الصندوق الرئيسي', nameEn: 'Main cash box', accountId: cash }).onConflictDoNothing();
  if (bank) await db.insert(cashBankAccounts).values({ code: 'BANK', kind: 'bank', nameAr: 'الحساب البنكي', nameEn: 'Main bank account', accountId: bank }).onConflictDoNothing();
  const cb = await db.select().from(cashBankAccounts);
  const cbId = (code: string) => cb.find((x) => x.code === code)?.id ?? null;
  const methods = [
    { code: 'cash', kind: 'cash' as const, nameAr: 'نقداً', nameEn: 'Cash', defaultCashBankAccountId: cbId('CASH'), sortOrder: 10 },
    { code: 'bank_transfer', kind: 'bank_transfer' as const, nameAr: 'تحويل بنكي', nameEn: 'Bank transfer', defaultCashBankAccountId: cbId('BANK'), sortOrder: 20 },
    { code: 'cliq', kind: 'cliq' as const, nameAr: 'كليك', nameEn: 'CliQ', defaultCashBankAccountId: cbId('BANK'), sortOrder: 30 },
    { code: 'card_manual', kind: 'card_manual' as const, nameAr: 'بطاقة (تسجيل يدوي)', nameEn: 'Card (recorded manually)', defaultCashBankAccountId: cbId('BANK'), sortOrder: 40 },
  ];
  await db.insert(paymentMethods).values(methods).onConflictDoNothing();
}
