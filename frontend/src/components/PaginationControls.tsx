
'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import RowsPerPageSelect from './RowsPerPageSelect';

interface PaginationControlsProps {
  page: number;
  pageSize: number;
  totalItems: number;
  itemLabel: string;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
}

export default function PaginationControls({
  page,
  pageSize,
  totalItems,
  itemLabel,
  onPageChange,
  onPageSizeChange,
}: PaginationControlsProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const currentPage = Math.min(page, totalPages);

  const firstItem =
    totalItems === 0 ? 0 : (currentPage - 1) * pageSize + 1;

  const lastItem = Math.min(currentPage * pageSize, totalItems);

  const recordLabel =
    totalItems === 1 ? itemLabel.replace(/s$/, '') : itemLabel;

  const visiblePages = Array.from(
    { length: totalPages },
    (_, index) => index + 1,
  ).filter(
    (pageNumber) =>
      pageNumber === 1 ||
      pageNumber === totalPages ||
      Math.abs(pageNumber - currentPage) <= 1,
  );

  return (
    <div className="flex flex-col gap-3 border-t border-[#e8edf3] bg-[#fcfdfe] px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
      <span className="text-[#758195]" aria-live="polite">
        Showing {firstItem}–{lastItem} of {totalItems} {recordLabel}
      </span>

      <div className="flex flex-wrap items-center gap-3 sm:justify-end">
        {onPageSizeChange && (
          <RowsPerPageSelect
            pageSize={pageSize}
            itemLabel={itemLabel}
            onPageSizeChange={onPageSizeChange}
          />
        )}

        <nav
          aria-label={`${itemLabel} pagination`}
          className="flex flex-wrap items-center gap-1"
        >
          <button
            type="button"
            onClick={() => onPageChange(currentPage - 1)}
            disabled={currentPage === 1}
            className="inline-flex items-center gap-1 rounded border border-[#e8edf3] px-2 py-1.5 text-[#17223a] hover:bg-[#f6f8fb] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span>Previous</span>
          </button>

          {visiblePages.map((pageNumber, index) => (
            <span key={pageNumber} className="inline-flex items-center gap-1">
              {index > 0 &&
                visiblePages[index - 1] !== pageNumber - 1 && (
                  <span className="px-1 text-[#8993a5]">…</span>
                )}

              <button
                type="button"
                onClick={() => onPageChange(pageNumber)}
                aria-current={
                  currentPage === pageNumber ? 'page' : undefined
                }
                aria-label={`Page ${pageNumber}`}
                className={`min-w-8 rounded px-2.5 py-1.5 text-xs font-bold ${
                  currentPage === pageNumber
                    ? 'bg-[#173e48] text-white'
                    : 'border border-[#e8edf3] text-[#17223a] hover:bg-[#f6f8fb]'
                }`}
              >
                {pageNumber}
              </button>
            </span>
          ))}

          <button
            type="button"
            onClick={() => onPageChange(currentPage + 1)}
            disabled={currentPage === totalPages}
            className="inline-flex items-center gap-1 rounded border border-[#e8edf3] px-2 py-1.5 text-[#17223a] hover:bg-[#f6f8fb] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span>Next</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </nav>
      </div>
    </div>
  );
}
