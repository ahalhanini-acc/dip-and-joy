import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';

type Tone = 'neutral' | 'berry' | 'success' | 'warning' | 'danger' | 'accent' | 'outline';

const ORDER_TONE: Record<string, Tone> = {
  new_request: 'berry', draft: 'outline', quotation_prepared: 'neutral', awaiting_customer_approval: 'warning',
  confirmed: 'success', scheduled: 'success', preparing: 'accent', ready_for_departure: 'accent', departed: 'accent',
  at_venue: 'accent', in_service: 'accent', service_completed: 'neutral', returning: 'neutral', returned: 'neutral',
  under_reconciliation: 'warning', awaiting_manager_approval: 'warning', operationally_closed: 'success', cancelled: 'danger',
};
const INQUIRY_TONE: Record<string, Tone> = { new: 'berry', contacted: 'neutral', follow_up_required: 'warning', interested: 'accent', converted: 'success', lost: 'danger', cancelled: 'outline' };
const UNIT_TONE: Record<string, Tone> = { available: 'success', reserved: 'berry', preparing: 'accent', deployed: 'accent', cleaning: 'neutral', under_maintenance: 'warning', out_of_service: 'danger', retired: 'outline' };
const RES_TONE: Record<string, Tone> = { hold: 'warning', confirmed: 'success', released: 'outline', expired: 'outline', cancelled: 'outline' };
const FIN_TONE: Record<string, Tone> = { not_invoiced: 'outline', deposit_received: 'accent', unpaid: 'warning', partially_paid: 'warning', fully_paid: 'success', overdue: 'danger', refunded: 'neutral', written_off: 'danger' };

const MAP = { order: ORDER_TONE, inquiry: INQUIRY_TONE, cartUnit: UNIT_TONE, reservation: RES_TONE, financial: FIN_TONE } as const;

export function StatusBadge({ kind, status }: { kind: keyof typeof MAP; status: string }) {
  const { t } = useTranslation();
  return (
    <Badge tone={MAP[kind][status] ?? 'neutral'} data-status={status}>
      {t(`status.${kind}.${status}`, { defaultValue: status })}
    </Badge>
  );
}
