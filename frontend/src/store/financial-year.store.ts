
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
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

  fetchFinancialYears: (preferActive?: boolean) => Promise<void>;
  selectFinancialYear: (id: string) => void;
}

export const useFinancialYearStore = create<FinancialYearState>()(
  persist(
    (set, get) => ({
    financialYears: [],
    selectedFinancialYear: null,
    activeFinancialYear: null,
    isLoading: false,
    error: null,

      // Load all financial years
      fetchFinancialYears: async (preferActive = false) => {
        set({ isLoading: true, error: null });

        try {
          const response = await api.get('/financial-years');

          const years: FinancialYear[] = response.data.data;

          if (!Array.isArray(years)) {
            throw new Error('Invalid financial year response');
          }

          const previousSelectedId =
            get().selectedFinancialYear?.id;

          // After closing, select the newly active year.
          // Otherwise, preserve the user's existing selection.
          const activeYear =
            years.find((year) => year.status === 'ACTIVE') || null;
          const selectedYear = preferActive
            ? activeYear
            : years.find((year) => year.id === previousSelectedId) ||
              activeYear ||
              years[0] ||
              null;

          set({
            financialYears: years,
            selectedFinancialYear: selectedYear,
            activeFinancialYear: activeYear,
            isLoading: false,
            error: null,
          });
        } catch (error: unknown) {
          console.error('Failed to load financial years:', error);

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
    }),
    {
      name: 'durozen-financial-year',
      partialize: (state) => ({
        selectedFinancialYear: state.selectedFinancialYear,
      }),
    },
  ),
);
