/**
 * Step 4 — printable invoice and credit note (same style as the quotation). The document payload must carry exactly
 * the issued figures, mark drafts, link a credit note to its invoice, and expose the e-invoicing (JoFotara) fields
 * as explicit placeholders until the accountant specifies them.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers';

type Client = Awaited<ReturnType<Harness['as']>>;
let h: Harness;
let acct: Client;
let sales: Client;
let customerId: string;
let invoice: { id: string; number: string };

beforeAll(async () => {
  h = await setup();
  acct = await h.as('accountant');
  sales = await h.as('sales_cs');
  customerId = (await sales.call('POST', '/api/customers', { fullName: 'Print Customer', phonePrimary: '0790008888', companyName: 'Print Co' })).json.customer.id;
  const draft = await acct.call('POST', '/api/invoices', { customerId, lines: [{ descriptionAr: 'عربة شوكولاتة', descriptionEn: 'Chocolate cart', quantity: '2', unitPrice: '125.250' }, { descriptionAr: 'نقل', descriptionEn: 'Transport', quantity: '1', unitPrice: '15.000' }] });
  expect(draft.status, JSON.stringify(draft.json)).toBe(201);
  invoice = draft.json.invoice;
});
afterAll(async () => h.close());

describe('invoice document', () => {
  it('a draft is printable but clearly marked as a draft', async () => {
    const r = await acct.call('GET', `/api/invoices/${invoice.id}/document`);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.document).toMatchObject({ kind: 'invoice', status: 'draft', isDraft: true });
  });

  it('an issued invoice carries its lines, totals, dates, customer and the company', async () => {
    const issued = await acct.call('POST', `/api/invoices/${invoice.id}/issue`, {});
    expect(issued.status).toBe(200);
    const d = (await acct.call('GET', `/api/invoices/${invoice.id}/document`)).json.document;
    expect(d).toMatchObject({ kind: 'invoice', status: 'issued', isDraft: false, number: issued.json.invoice.number, subtotal: '265.500', total: '265.500', outstanding: '265.500', currency: 'JOD' });
    expect(d.issueDate).toBe(issued.json.invoice.issueDate);
    expect(d.dueDate).toBe(issued.json.invoice.dueDate);
    expect(d.customer).toMatchObject({ fullName: 'Print Customer', companyName: 'Print Co' });
    expect(d.lines.map((l: { descriptionAr: string; quantity: string; unitPrice: string; lineTotal: string }) => [l.descriptionAr, l.unitPrice, l.lineTotal])).toEqual([
      ['عربة شوكولاتة', '125.250', '250.500'],
      ['نقل', '15.000', '15.000'],
    ]);
    expect(d.company.nameAr).toBeTruthy();
    // e-invoicing fields are placeholders until the accountant specifies them — never invented values
    expect(d.eInvoicing).toEqual({ status: 'not_configured', sellerTaxNumber: null, jofotaraUuid: null, qrPayload: null });
  });

  it('a credit note names the invoice it corrects', async () => {
    const cn = await acct.call('POST', `/api/invoices/${invoice.id}/credit-note`, { amount: '15.000', reason: 'transport not used' });
    expect(cn.status, JSON.stringify(cn.json)).toBe(201);
    const id = cn.json.creditNote?.id ?? cn.json.invoice?.id;
    const d = (await acct.call('GET', `/api/invoices/${id}/document`)).json.document;
    expect(d).toMatchObject({ kind: 'credit_note', total: '15.000', originalInvoiceNumber: (await acct.call('GET', `/api/invoices/${invoice.id}`)).json.invoice.number });
  });

  it('needs its own permission key', async () => {
    expect((await sales.call('GET', `/api/invoices/${invoice.id}/document`)).status).toBe(403);
    expect((await acct.call('GET', '/api/invoices/00000000-0000-4000-8000-000000000000/document')).status).toBe(404);
  });
});
