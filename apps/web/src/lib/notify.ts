import i18n from 'i18next';
import { toast } from 'sonner';
import { errorCode } from './api';

/** The translated (Arabic by default) message for an API or network failure — never a raw technical message. */
export function errorMessage(err: unknown): string {
  return i18n.t(`errors.${errorCode(err)}`, { defaultValue: i18n.t('errors.generic') });
}

/** Shows a failure the user must not miss (DJ-AUDIT-0021). Kept visible until dismissed. */
export function toastError(err: unknown) {
  toast.error(errorMessage(err), { duration: Infinity, id: `err-${errorCode(err)}-${Date.now()}` });
}
