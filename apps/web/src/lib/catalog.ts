import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export interface Unit { id: string; code: string; nameAr: string; nameEn: string; dimension: string; isActive: boolean }
export interface Conversion { id: string; productId: string | null; fromUnitId: string; toUnitId: string; factor: string }
export interface Category { id: string; code: string; nameAr: string; nameEn: string; sortOrder: number; isActive: boolean }
export interface Product {
  id: string; sku: string; categoryId: string; nameAr: string; nameEn: string; descriptionAr: string | null; descriptionEn: string | null;
  purchaseUnitId: string; inventoryUnitId: string; recipeUnitId: string; standardCost: string | null; sellingPrice: string | null; minStock: string;
  shelfLifeDays: number | null; allergens: string[]; isStockTracked: boolean; isService: boolean; isActive: boolean; costHidden: boolean;
}
export interface TaxRate { id: string; code: string; nameAr: string; nameEn: string; ratePercent: string; isDefault: boolean; isActive: boolean; effectiveFrom: string }

export const useUnits = () => useQuery({ queryKey: ['units'], queryFn: () => api<{ units: Unit[]; conversions: Conversion[] }>('/api/units'), staleTime: 60_000 });
export const useCategories = () => useQuery({ queryKey: ['product-categories'], queryFn: () => api<{ items: Category[] }>('/api/product-categories'), staleTime: 60_000 });
export const useProducts = () => useQuery({ queryKey: ['products'], queryFn: () => api<{ items: Product[] }>('/api/products'), staleTime: 30_000 });
export const useTaxRates = (enabled = true) => useQuery({ queryKey: ['tax-rates'], queryFn: () => api<{ items: TaxRate[] }>('/api/tax-rates'), enabled });
