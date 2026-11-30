import { Download, RotateCcw, Upload } from 'lucide-react';
import type { RenderMode } from '../../shared/contracts';
import { Button } from './ui/Button';
import { SegmentedControl } from './ui/SegmentedControl';

interface ActionBarProps {
  renderMode: RenderMode;
  onRenderModeChange: (mode: RenderMode) => void;
  onApply: () => void;
  onReset: () => void;
  onDownload: () => void;
  onStartOver: () => void;
  isBusy: boolean;
  isApplying: boolean;
  hasFields: boolean;
  hasModifications: boolean;
  canDownload: boolean;
}

export function ActionBar({
  renderMode,
  onRenderModeChange,
  onApply,
  onReset,
  onDownload,
  onStartOver,
  isBusy,
  isApplying,
  hasFields,
  hasModifications,
  canDownload,
}: ActionBarProps) {
  return (
    <div
      data-testid="action-bar"
      className="fixed bottom-0 inset-x-0 z-30 lg:sticky lg:inset-auto bg-[#101216]/95 lg:bg-[#101216] backdrop-blur-sm border-t border-[#22262F] px-3 sm:px-6 py-2.5 lg:py-3.5"
    >
      <div className="flex flex-col gap-2 lg:gap-3">
        <div className="flex items-center justify-between gap-2">
          <Button
            variant="primary"
            size="md"
            disabled={isBusy || !hasFields}
            onClick={onApply}
            className="flex-1 sm:flex-none"
          >
            <span>{isApplying ? 'Applying…' : 'Apply changes'}</span>
            <kbd className="hidden sm:inline-block ml-1 px-1.5 py-0.5 text-[10px] font-mono bg-white/15 rounded">
              ⌘↵
            </kbd>
          </Button>

          <SegmentedControl<RenderMode>
            label="Render mode"
            value={renderMode}
            disabled={isBusy}
            onChange={onRenderModeChange}
            options={[
              { value: 'inpaint', label: 'Inpaint' },
              { value: 'full', label: 'Full' },
            ]}
          />
        </div>

        <div className="flex items-center justify-between sm:justify-start gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={isBusy || !hasModifications}
            onClick={onReset}
            aria-label="Reset edited fields"
            className="flex-1 sm:flex-none"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset</span>
          </Button>

          <Button
            variant="secondary"
            size="sm"
            disabled={isBusy || !canDownload}
            onClick={onDownload}
            aria-label="Download PNG"
            className="flex-1 sm:flex-none"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Download PNG</span>
          </Button>

          <Button
            variant="ghost"
            size="sm"
            disabled={isBusy}
            onClick={onStartOver}
            aria-label="Start over"
            className="sm:ml-auto"
          >
            <Upload className="w-3.5 h-3.5 sm:hidden" aria-hidden="true" />
            <span>Start over</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
