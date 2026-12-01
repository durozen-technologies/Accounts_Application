
import { create } from 'zustand';
import api from '../lib/api';

export interface FinancialYear {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: 'ACTIVE' | 'CLOSED';
}

interface FinancialYearState {
  financialYears: FinancialYear[];
  selectedFinancialYear: FinancialYear | null;
  activeFinancialYear: FinancialYear | null;
  isLoading: boolean;
  error: string | null;

  fetchFinancialYears: () => Promise<void>;
  selectFinancialYear: (id: string) => void;
}

export const useFinancialYearStore =
  create<FinancialYearState>((set, get) => ({
    financialYears: [],
    selectedFinancialYear: null,
    activeFinancialYear: null,
    isLoading: false,
    error: null,

    // Load all financial years
    fetchFinancialYears: async () => {
      set({ isLoading: true, error: null });

      try {
        const response = await api.get('/financial-years');

        const years: FinancialYear[] =
          response.data.data;

        if (!Array.isArray(years)) {
          throw new Error('Invalid financial year response');
        }

        const previousSelectedId =
          get().selectedFinancialYear?.id;

        // Preserve the user's selection when refreshing.
        // Otherwise, select the active financial year.
        const selectedYear =
          years.find(
            (year) => year.id === previousSelectedId,
          ) ||
          years.find((year) => year.status === 'ACTIVE') ||
          years[0] ||
          null;

        set({
          financialYears: years,
          selectedFinancialYear: selectedYear,
          activeFinancialYear:
            years.find((year) => year.status === 'ACTIVE') || null,
          isLoading: false,
          error: null,
        });
      } catch (error: unknown) {
        console.error(
          'Failed to load financial years:',
          error,
        );

        set({
          isLoading: false,
          error: 'Unable to load financial years.',
        });
      }
    },

    // Change selected financial year
    selectFinancialYear: (id: string) => {
      const selectedYear = get().financialYears.find(
        (year) => year.id === id,
      );

      if (selectedYear) {
        set({
          selectedFinancialYear: selectedYear,
        });
      }
    },
  }));
