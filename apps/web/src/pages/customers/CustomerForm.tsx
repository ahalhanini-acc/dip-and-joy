import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Field, Input, NativeSelect, Textarea } from '@/components/ui/input';

export interface CustomerFormValue {
  customerType: 'individual' | 'company';
  fullName: string;
  companyName: string;
  phonePrimary: string;
  phoneSecondary: string;
  whatsapp: string;
  whatsappConsent: boolean;
  email: string;
  city: string;
  area: string;
  address: string;
  contactSource: string;
  notes: string;
}

export const emptyCustomer: CustomerFormValue = { customerType: 'individual', fullName: '', companyName: '', phonePrimary: '', phoneSecondary: '', whatsapp: '', whatsappConsent: false, email: '', city: '', area: '', address: '', contactSource: 'whatsapp', notes: '' };

export function useCustomerForm(initial: CustomerFormValue = emptyCustomer) {
  return useState<CustomerFormValue>(initial);
}

export function CustomerFields({ value, onChange }: { value: CustomerFormValue; onChange: (v: CustomerFormValue) => void }) {
  const { t } = useTranslation();
  const set = (k: keyof CustomerFormValue) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field id="cf-type" label={t('customers.type')}>
        <NativeSelect id="cf-type" value={value.customerType} onChange={set('customerType')}>
          <option value="individual">{t('customers.individual')}</option>
          <option value="company">{t('customers.company')}</option>
        </NativeSelect>
      </Field>
      <Field id="cf-source" label={t('customers.source')}>
        <NativeSelect id="cf-source" value={value.contactSource} onChange={set('contactSource')}>
          {['instagram', 'whatsapp', 'phone_call', 'website', 'referral', 'other'].map((s) => (
            <option key={s} value={s}>{t(`source.${s}`)}</option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="cf-name" label={t('customers.name')}>
        <Input id="cf-name" value={value.fullName} onChange={set('fullName')} required minLength={2} maxLength={160} />
      </Field>
      {value.customerType === 'company' && (
        <Field id="cf-company" label={t('customers.companyName')}>
          <Input id="cf-company" value={value.companyName} onChange={set('companyName')} maxLength={160} />
        </Field>
      )}
      <Field id="cf-phone" label={t('customers.phone')}>
        <Input id="cf-phone" type="tel" dir="ltr" className="ltr-data" value={value.phonePrimary} onChange={set('phonePrimary')} required placeholder="07XXXXXXXX" />
      </Field>
      <Field id="cf-phone2" label={`${t('customers.phone2')} (${t('common.optional')})`}>
        <Input id="cf-phone2" type="tel" dir="ltr" className="ltr-data" value={value.phoneSecondary} onChange={set('phoneSecondary')} />
      </Field>
      <Field id="cf-whatsapp" label={`${t('customers.whatsapp')} (${t('common.optional')})`}>
        <Input id="cf-whatsapp" type="tel" dir="ltr" className="ltr-data" value={value.whatsapp} onChange={set('whatsapp')} />
      </Field>
      <Field id="cf-email" label={`${t('customers.email')} (${t('common.optional')})`}>
        <Input id="cf-email" type="email" dir="ltr" className="ltr-data" value={value.email} onChange={set('email')} />
      </Field>
      <Field id="cf-city" label={t('customers.city')}>
        <Input id="cf-city" value={value.city} onChange={set('city')} maxLength={80} />
      </Field>
      <Field id="cf-area" label={t('customers.area')}>
        <Input id="cf-area" value={value.area} onChange={set('area')} maxLength={80} />
      </Field>
      <Field id="cf-address" label={t('customers.address')} className="sm:col-span-2">
        <Input id="cf-address" value={value.address} onChange={set('address')} maxLength={500} />
      </Field>
      <label className="flex items-center gap-2 text-sm sm:col-span-2">
        <input type="checkbox" checked={value.whatsappConsent} onChange={(e) => onChange({ ...value, whatsappConsent: e.target.checked })} className="size-4 accent-berry" />
        {t('customers.whatsappConsent')}
      </label>
      <Field id="cf-notes" label={t('customers.notes')} className="sm:col-span-2">
        <Textarea id="cf-notes" value={value.notes} onChange={set('notes')} maxLength={4000} />
      </Field>
    </div>
  );
}
