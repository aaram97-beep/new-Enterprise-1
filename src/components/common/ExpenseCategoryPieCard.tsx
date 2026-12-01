import React, { useMemo } from 'react';
import { useIMS } from '../../context/IMSContext';
import {
  computeExpensePieSlices,
  type ExpenseCategorySummary,
} from '../../utils/expenses';

interface ExpenseCategoryPieCardProps {
  byCategory: ExpenseCategorySummary[];
  totalAmount: number;
  title?: string;
  className?: string;
}

export const ExpenseCategoryPieCard: React.FC<ExpenseCategoryPieCardProps> = ({
  byCategory,
  totalAmount,
  title = 'Expenses by Category',
  className = '',
}) => {
  const { t } = useIMS();

  const slices = useMemo(
    () => computeExpensePieSlices(byCategory, totalAmount),
    [byCategory, totalAmount]
  );

  return (
    <div
      className={`min-w-0 overflow-hidden rounded-xl border border-slate-200 p-3 bg-slate-50/70 flex flex-col justify-between gap-2 ${className}`}
    >
      <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-500 truncate">
        {t(title)}
      </div>

      <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
        {/* Pie Chart */}
        <div className="shrink-0 flex items-center justify-center">
          <svg
            viewBox="0 0 100 100"
            className="w-20 h-20 sm:w-24 sm:h-24 shrink-0"
            role="img"
            aria-label={t(title)}
          >
            {slices.length === 0 && (
              <>
                <circle cx="50" cy="50" r="44" fill="#e2e8f0" />
                <circle cx="50" cy="50" r="22" fill="#f8fafc" />
              </>
            )}
            {slices.length === 1 && (
              <circle cx="50" cy="50" r="46" fill={slices[0].color}>
                <title>{`${t(slices[0].category)}: ${slices[0].displayPercent}`}</title>
              </circle>
            )}
            {slices.length > 1 &&
              slices.map((s) =>
                s.pathData ? (
                  <path
                    key={s.category}
                    d={s.pathData}
                    fill={s.color}
                    stroke="#ffffff"
                    strokeWidth="1.4"
                  >
                    <title>{`${t(s.category)}: ${s.displayPercent}`}</title>
                  </path>
                ) : (
                  <circle key={s.category} cx="50" cy="50" r="46" fill={s.color}>
                    <title>{`${t(s.category)}: ${s.displayPercent}`}</title>
                  </circle>
                )
              )}
          </svg>
        </div>

        {/* Color Legend & Percentages List */}
        <div className="flex-1 min-w-0 max-h-24 overflow-y-auto pr-1 space-y-1">
          {slices.length === 0 ? (
            <div className="text-xs text-slate-400 truncate">{t('No expense data')}</div>
          ) : (
            slices.map((s) => (
              <div
                key={s.category}
                className="flex items-center justify-between gap-2 min-w-0 text-xs"
              >
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <svg className="w-2.5 h-2.5 shrink-0" viewBox="0 0 10 10" aria-hidden="true">
                    <circle cx="5" cy="5" r="5" fill={s.color} />
                  </svg>
                  <span
                    className="truncate text-slate-700 font-medium"
                    title={t(s.category)}
                  >
                    {t(s.category)}
                  </span>
                </div>
                <span className="shrink-0 font-semibold tabular-nums text-slate-900">
                  {s.displayPercent}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
