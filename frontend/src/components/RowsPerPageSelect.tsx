'use client';

interface RowsPerPageSelectProps {
  pageSize: number;
  itemLabel: string;
  onPageSizeChange: (pageSize: number) => void;
}

export default function RowsPerPageSelect({
  pageSize,
  itemLabel,
  onPageSizeChange,
}: RowsPerPageSelectProps) {
  return (
    <label className="flex shrink-0 items-center justify-between gap-2 rounded-lg border border-[#e8edf3] bg-white px-3 py-2 text-xs text-[#758195]">
      <span className="whitespace-nowrap">Rows per page:</span>
      <select
        aria-label={`Rows per page for ${itemLabel}`}
        value={pageSize}
        onChange={(event) => onPageSizeChange(Number(event.target.value))}
        className="rounded border border-[#e8edf3] bg-white px-2 py-1.5 text-xs font-semibold text-[#17223a]"
      >
        {[4, 10, 25, 35].map((size) => (
          <option key={size} value={size}>
            {size}
          </option>
        ))}
      </select>
    </label>
  );
}
