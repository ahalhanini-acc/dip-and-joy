import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export interface Lookup { id: string; code: string; nameAr: string; nameEn: string; isActive: boolean }
export interface Zone extends Lookup { fee: string; estimatedTravelMinutes: number }

export function useLookups() {
  return useQuery({
    queryKey: ['lookups'],
    queryFn: () => api<{ eventTypes: Lookup[]; transportationZones: Zone[]; staff: { id: string; fullName: string }[] }>('/api/lookups'),
    staleTime: 5 * 60_000,
  });
}
