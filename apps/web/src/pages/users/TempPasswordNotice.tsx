import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '@/components/ui/feedback';
import { AsyncButton } from '@/components/ui/async-button';

export function TempPasswordNotice({ password }: { password: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{t('users.tempPasswordBody')}</p>
      <div className="flex items-center gap-2 rounded-md border border-border bg-muted p-3">
        <code className="ltr-data flex-1 select-all font-mono text-lg tracking-wider" data-testid="temp-password">
          {password}
        </code>
        <AsyncButton
          type="button"
          variant="outline"
          size="sm"
          action={async () => {
            try {
              await navigator.clipboard.writeText(password);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch {
              /* clipboard unavailable: the text is selectable */
            }
          }}
        >
          {copied ? <Check /> : <Copy />}
          {copied ? t('common.copied') : t('common.copy')}
        </AsyncButton>
      </div>
      <Alert tone="warning">{t('users.tempPasswordWarning')}</Alert>
    </div>
  );
}
