import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { RoleSummary, UserRow } from '@/lib/types';

export function useRoles() {
  const { can } = useAuth();
  return useQuery({ queryKey: ['roles'], queryFn: () => api<{ items: RoleSummary[] }>('/api/roles'), enabled: can('roles.view') });
}

export function UserStatusBadge({ user }: { user: Pick<UserRow, 'isActive' | 'lockedUntil' | 'mustChangePassword'> }) {
  const { t } = useTranslation();
  if (!user.isActive) return <Badge tone="danger">{t('users.status.inactive')}</Badge>;
  if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) return <Badge tone="warning">{t('users.status.locked')}</Badge>;
  if (user.mustChangePassword) return <Badge tone="berry">{t('users.status.mustChange')}</Badge>;
  return <Badge tone="success">{t('users.status.active')}</Badge>;
}

export function TierBadge({ tier }: { tier: 'owner' | 'manager' | 'staff' }) {
  const { t } = useTranslation();
  return <Badge tone={tier === 'owner' ? 'berry' : tier === 'manager' ? 'warning' : 'outline'}>{t(`roles.tier.${tier}`)}</Badge>;
}
