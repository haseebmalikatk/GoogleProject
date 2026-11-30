import { useEffect, useRef } from 'react';
import {
  FIELD_GROUPS,
  type ExtractedField,
  type FieldGroup,
} from '../../shared/contracts';

interface FieldListProps {
  fields: readonly ExtractedField[];
  values: Record<string, string>;
  activeFieldKey: string | null;
  hoveredFieldKey: string | null;
  isExtracting: boolean;
  isApplying: boolean;
  onChangeValue: (key: string, value: string) => void;
  onFocusField: (key: string | null) => void;
  onHoverField: (key: string | null) => void;
}

const GROUP_LABELS: Record<FieldGroup, string> = {
  header: 'Header',
  portrait: 'Portrait',
  'data rows': 'Data rows',
  'dense monospace block': 'Dense monospace block',
  footer: 'Footer',
};

const SKELETON_GROUPS = [
  { title: 'Header', count: 2 },
  { title: 'Data rows', count: 5 },
  { title: 'Dense monospace block', count: 2 },
] as const;

export function FieldList({
  fields,
  values,
  activeFieldKey,
  hoveredFieldKey,
  isExtracting,
  isApplying,
  onChangeValue,
  onFocusField,
  onHoverField,
}: FieldListProps) {
  const inputRefs = useRef<Record<string, HTMLInputElement | HTMLTextAreaElement | null>>({});

  // Focus corresponding input when user clicks a bbox on the image
  useEffect(() => {
    if (!activeFieldKey) return;
    const el = inputRefs.current[activeFieldKey];
    if (el && document.activeElement !== el) {
      el.focus({ preventScroll: false });
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [activeFieldKey]);

  if (isExtracting) {
    return (
      <div
        data-testid="fields-skeleton"
        aria-busy="true"
        aria-label="Extracting document fields"
        className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-6"
      >
        {SKELETON_GROUPS.map((group) => (
          <div key={group.title} className="space-y-3">
            <div className="h-3.5 w-28 rounded bg-[#1B1F27] animate-pulse" />
            <div className="space-y-3">
              {Array.from({ length: group.count }).map((_, idx) => (
                <div key={idx} className="space-y-1.5">
                  <div className="h-3 w-24 rounded bg-[#161920] animate-pulse" />
                  <div className="h-10 w-full rounded-md bg-[#14171D] border border-[#1E222B] animate-pulse" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  const grouped = FIELD_GROUPS.map((group) => ({
    group,
    title: GROUP_LABELS[group],
    items: fields.filter((f) => f.group === group),
  })).filter((section) => section.items.length > 0);

  return (
    <div
      data-testid="fields-list"
      className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-7 pb-28 lg:pb-6"
    >
      {grouped.map((section) => {
        const isMonospaceGroup = section.group === 'dense monospace block';

        return (
          <section key={section.group} aria-label={section.title}>
            <div className="flex items-baseline justify-between pb-2 mb-3 border-b border-[#1C2028]">
              <h2 className="text-[13px] font-semibold text-[#C8CDD6] tracking-tight">
                {section.title}
              </h2>
              <span className="text-xs font-mono tabular-nums text-[#68707D]">
                {section.items.length}
              </span>
            </div>

            <div className="space-y-3.5">
              {section.items.map((field) => {
                const currentValue = values[field.key] ?? field.value;
                const isModified = currentValue !== field.value;
                const isFocused = activeFieldKey === field.key;
                const isHovered = hoveredFieldKey === field.key;
                const inputId = `field-input-${field.key}`;
                const useTextarea =
                  currentValue.includes('\n') || currentValue.length > 72;

                const sharedClassName = `w-full rounded-md bg-[#0F1115] px-3 py-2 text-sm text-[#F1F3F5] placeholder-[#525A66] border transition-colors duration-150 focus:outline-none disabled:opacity-50 ${
                  isMonospaceGroup ? 'font-mono text-[13px] tracking-tight' : ''
                } ${
                  isFocused
                    ? 'border-[#3B82F6] ring-1 ring-[#3B82F6]/40 bg-[#12161E]'
                    : isHovered
                      ? 'border-[#3A475C]'
                      : isModified
                        ? 'border-[#3B82F6]/50'
                        : 'border-[#242830] hover:border-[#323844]'
                }`;

                return (
                  <div
                    key={field.key}
                    onMouseEnter={() => onHoverField(field.key)}
                    onMouseLeave={() => onHoverField(null)}
                  >
                    <div className="flex items-baseline justify-between gap-2 mb-1.5">
                      <label
                        htmlFor={inputId}
                        className={`text-xs font-medium transition-colors ${
                          isFocused ? 'text-[#93C5FD]' : 'text-[#949BA6]'
                        }`}
                      >
                        {field.label}
                      </label>
                      {isModified && (
                        <span className="text-[11px] text-[#60A5FA] font-medium">
                          Edited
                        </span>
                      )}
                    </div>

                    {useTextarea ? (
                      <textarea
                        ref={(el) => {
                          inputRefs.current[field.key] = el;
                        }}
                        id={inputId}
                        rows={2}
                        value={currentValue}
                        disabled={isApplying}
                        onChange={(e) => onChangeValue(field.key, e.target.value)}
                        onFocus={() => onFocusField(field.key)}
                        className={`${sharedClassName} resize-y min-h-[56px]`}
                      />
                    ) : (
                      <input
                        ref={(el) => {
                          inputRefs.current[field.key] = el;
                        }}
                        id={inputId}
                        type="text"
                        value={currentValue}
                        disabled={isApplying}
                        onChange={(e) => onChangeValue(field.key, e.target.value)}
                        onFocus={() => onFocusField(field.key)}
                        className={`${sharedClassName} h-10`}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
