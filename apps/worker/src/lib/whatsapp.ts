/**
 * WhatsApp delivery. Without provider credentials the integration is UNCONFIGURED: nothing is sent,
 * the delivery is recorded as not sent, and staff get a manual wa.me share link instead.
 * A message is only ever marked submitted when the provider returns a message id.
 */
export interface WhatsAppProvider {
  readonly name: string;
  sendText(to: string, body: string): Promise<{ providerMessageId: string }>;
}

/** WhatsApp Cloud API (Meta). Only constructed when both secrets exist. */
export function cloudApiProvider(token: string, phoneNumberId: string): WhatsAppProvider {
  return {
    name: 'whatsapp_cloud_api',
    async sendText(to, body) {
      const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body } }),
      });
      if (!res.ok) throw new Error(`provider_http_${res.status}`);
      const json = (await res.json()) as { messages?: { id?: string }[] };
      const id = json.messages?.[0]?.id;
      if (!id) throw new Error('provider_no_message_id');
      return { providerMessageId: id };
    },
  };
}

/** Jordan numbers: 07XXXXXXXX → 9627XXXXXXXX (digits only, as wa.me expects). */
export function toWhatsAppNumber(phone: string): string | null {
  const d = phone.replace(/\D/g, '');
  if (/^9627\d{8}$/.test(d)) return d;
  if (/^07\d{8}$/.test(d)) return `962${d.slice(1)}`;
  if (/^7\d{8}$/.test(d)) return `962${d}`;
  return d.length >= 8 ? d : null;
}

export const manualShareLink = (to: string, body: string) => `https://wa.me/${to}?text=${encodeURIComponent(body)}`;

export function renderTemplate(body: string, vars: Record<string, string>) {
  return body.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k: string) => vars[k] ?? '');
}
