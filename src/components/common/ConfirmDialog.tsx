import React from 'react';
import { AlertTriangle, Archive, Ban } from 'lucide-react';
import { Modal } from './Modal';
import { useIMS } from '../../context/IMSContext';
import type { DeleteImpactPreview } from '../../utils/deleteImpact';

interface ConfirmDialogProps {
  isOpen?: boolean;
  preview: DeleteImpactPreview | null;
  onClose: () => void;
  onConfirm: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  preview,
  onClose,
  onConfirm,
}) => {
  const { t } = useIMS();

  if (!preview || isOpen === false) return null;

  const isBlocked = Boolean(preview.blockedReason);
  const isDanger = preview.variant === 'danger';

  return (
    <Modal
      isOpen={isOpen ?? Boolean(preview)}
      onClose={onClose}
      title={preview.title}
      subtitle={preview.subtitle}
      maxWidth="max-w-md"
      closeOnBackdropClick
      closeOnEscape
    >
      <div className="space-y-4 text-xs sm:text-sm">
        <div
          className={`rounded-xl border p-3.5 space-y-2 ${
            isDanger
              ? 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/60'
              : 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/60'
          }`}
        >
          <div
            className={`flex items-center gap-2 font-semibold text-xs uppercase tracking-wide ${
              isDanger
                ? 'text-rose-700 dark:text-rose-300'
                : 'text-amber-800 dark:text-amber-300'
            }`}
          >
            {isBlocked ? (
              <Ban className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>
              {isBlocked ? t('Action Blocked') : t('What will happen')}
            </span>
          </div>

          <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
            {preview.impacts.map((line, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-current shrink-0 opacity-60" />
                <span>{line}</span>
              </li>
            ))}
          </ul>

          {isBlocked && preview.blockedReason && (
            <div className="pt-1.5 border-t border-rose-200/80 dark:border-rose-800/60 text-xs font-semibold text-rose-800 dark:text-rose-200">
              {preview.blockedReason}
            </div>
          )}
        </div>

        {!isBlocked && preview.archiveNote && (
          <div className="flex items-start gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            <Archive className="w-4 h-4 shrink-0 mt-0.5 text-slate-500 dark:text-slate-400" />
            <span>{preview.archiveNote}</span>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-medium cursor-pointer"
          >
            {isBlocked ? t('Close') : t('Cancel')}
          </button>
          {!isBlocked && (
            <button
              type="button"
              onClick={() => {
                onConfirm();
                onClose();
              }}
              className={`px-4 py-2 rounded-xl text-white text-xs sm:text-sm font-semibold shadow-sm cursor-pointer ${
                isDanger
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-amber-600 hover:bg-amber-700'
              }`}
            >
              {preview.confirmLabel}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
};
