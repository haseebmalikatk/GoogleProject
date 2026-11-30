import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type WheelEvent,
} from 'react';
import { Hand, Maximize2, Minus, Plus, Search } from 'lucide-react';
import type { ExtractedField } from '../../shared/contracts';
import { SegmentedControl } from './ui/SegmentedControl';

type PointerTool = 'zoom' | 'pan';
type ViewLayer = 'original' | 'edited';

interface ImageViewportProps {
  originalImageUrl: string;
  editedImageUrl: string | null;
  fields: readonly ExtractedField[];
  editedValues: Record<string, string>;
  activeFieldKey: string | null;
  hoveredFieldKey: string | null;
  isExtracting: boolean;
  isApplying: boolean;
  onSelectField: (key: string) => void;
  onHoverField: (key: string | null) => void;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function ImageViewport({
  originalImageUrl,
  editedImageUrl,
  fields,
  editedValues,
  activeFieldKey,
  hoveredFieldKey,
  isExtracting,
  isApplying,
  onSelectField,
  onHoverField,
}: ImageViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [tool, setTool] = useState<PointerTool>('zoom');
  const [viewLayer, setViewLayer] = useState<ViewLayer>('original');
  const [isDraggingPointer, setIsDraggingPointer] = useState(false);

  const dragOriginRef = useRef<{
    x: number;
    y: number;
    startZoom: number;
    startPanX: number;
    startPanY: number;
    mode: PointerTool;
    moved: boolean;
  } | null>(null);

  // Switch automatically to edited view when a new edited image arrives
  useEffect(() => {
    if (editedImageUrl) {
      setViewLayer('edited');
    } else {
      setViewLayer('original');
    }
  }, [editedImageUrl]);

  const handleResetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const stepZoom = useCallback((delta: number) => {
    setZoom((prev) => {
      const next = clamp(Math.round((prev + delta) * 100) / 100, MIN_ZOOM, MAX_ZOOM);
      if (next <= 1) {
        setPan({ x: 0, y: 0 });
      }
      return next;
    });
  }, []);

  const handleWheel = useCallback((e: WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      setZoom((prev) => {
        const next = clamp(prev * factor, MIN_ZOOM, MAX_ZOOM);
        if (next <= 1) setPan({ x: 0, y: 0 });
        return next;
      });
    }
  }, []);

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // Ignore pointer down directly on bbox buttons so click-to-focus remains effortless
    if ((e.target as HTMLElement).closest('button[data-bbox-key]')) {
      return;
    }

    const effectiveMode: PointerTool = e.altKey ? 'zoom' : tool;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingPointer(true);
    dragOriginRef.current = {
      x: e.clientX,
      y: e.clientY,
      startZoom: zoom,
      startPanX: pan.x,
      startPanY: pan.y,
      mode: effectiveMode,
      moved: false,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;

    const dx = e.clientX - origin.x;
    const dy = e.clientY - origin.y;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
      origin.moved = true;
    }

    if (origin.mode === 'zoom') {
      // Dragging right or up zooms in; dragging left or down zooms out
      const delta = (dx - dy) * 0.0055;
      const nextZoom = clamp(origin.startZoom * Math.exp(delta), MIN_ZOOM, MAX_ZOOM);
      setZoom(nextZoom);
      if (nextZoom <= 1) {
        setPan({ x: 0, y: 0 });
      }
    } else {
      setPan({
        x: origin.startPanX + dx,
        y: origin.startPanY + dy,
      });
    }
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (dragOriginRef.current) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      dragOriginRef.current = null;
      setIsDraggingPointer(false);
    }
  };

  const displayedSrc =
    viewLayer === 'edited' && editedImageUrl ? editedImageUrl : originalImageUrl;
  const showOverlays = !isExtracting && !isApplying && fields.length > 0 && viewLayer === 'original';

  return (
    <section
      aria-label="Document preview"
      className="flex flex-col bg-[#0E1014] border-b lg:border-b-0 lg:border-r border-[#1F232B] min-h-[340px] lg:min-h-0 lg:h-full overflow-hidden"
    >
      {/* Compact Viewport Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2 border-b border-[#1D2129] bg-[#111318] shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          <SegmentedControl<PointerTool>
            label="Pointer interaction mode"
            value={tool}
            onChange={setTool}
            options={[
              { value: 'zoom', label: 'Drag zoom' },
              { value: 'pan', label: 'Pan' },
            ]}
          />
          {editedImageUrl && (
            <SegmentedControl<ViewLayer>
              label="Preview layer"
              value={viewLayer}
              onChange={setViewLayer}
              options={[
                { value: 'original', label: 'Original' },
                { value: 'edited', label: 'Edited' },
              ]}
            />
          )}
        </div>

        <div className="flex items-center gap-0.5 sm:gap-1 text-xs text-[#949BA6] ml-auto">
          <button
            type="button"
            onClick={() => stepZoom(-0.25)}
            aria-label="Zoom out"
            className="w-8 h-8 rounded-md flex items-center justify-center hover:bg-[#1C2028] hover:text-[#F1F3F5] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
          >
            <Minus className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <span
            data-testid="zoom-readout"
            className="w-11 text-center font-mono tabular-nums text-[12px] text-[#D8DCE3]"
          >
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => stepZoom(0.25)}
            aria-label="Zoom in"
            className="w-8 h-8 rounded-md flex items-center justify-center hover:bg-[#1C2028] hover:text-[#F1F3F5] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleResetView}
            aria-label="Fit image to viewport"
            className="h-8 px-2 rounded-md flex items-center gap-1 hover:bg-[#1C2028] hover:text-[#F1F3F5] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
          >
            <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Fit</span>
          </button>
        </div>
      </div>

      {/* Interactive Canvas Container */}
      <div
        ref={containerRef}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        data-testid="image-stage"
        className={`relative flex-1 overflow-hidden flex items-center justify-center p-4 sm:p-6 select-none touch-none ${
          tool === 'zoom'
            ? isDraggingPointer
              ? 'cursor-ns-resize'
              : 'cursor-zoom-in'
            : isDraggingPointer
              ? 'cursor-grabbing'
              : 'cursor-grab'
        }`}
      >
        <div
          className="relative inline-block max-w-full max-h-full origin-center"
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            transition: isDraggingPointer
              ? 'none'
              : 'transform 140ms cubic-bezier(0.16, 1, 0.3, 1)',
          }}
        >
          <img
            src={displayedSrc}
            alt={viewLayer === 'edited' ? 'Edited document image' : 'Uploaded document image'}
            referrerPolicy="no-referrer"
            draggable={false}
            className={`block max-w-full max-h-[52vh] lg:max-h-[calc(100vh-148px)] w-auto h-auto rounded-sm border border-[#242830] ${
              isApplying ? 'blur-sm opacity-60 transition-[filter,opacity] duration-200' : ''
            }`}
          />

          {/* Bounding box overlays aligned strictly to image coordinate space */}
          {showOverlays && (
            <div className="absolute inset-0 pointer-events-none" data-testid="bbox-layer">
              {fields.map((field) => {
                const [x, y, w, h] = field.bbox;
                const isActive = activeFieldKey === field.key;
                const isHovered = hoveredFieldKey === field.key;
                const isModified =
                  editedValues[field.key] !== undefined &&
                  editedValues[field.key] !== field.value;

                return (
                  <button
                    key={field.key}
                    type="button"
                    data-bbox-key={field.key}
                    data-active={isActive ? 'true' : 'false'}
                    aria-label={`Focus field ${field.label}`}
                    onClick={() => onSelectField(field.key)}
                    onMouseEnter={() => onHoverField(field.key)}
                    onMouseLeave={() => onHoverField(null)}
                    style={{
                      left: `${x * 100}%`,
                      top: `${y * 100}%`,
                      width: `${w * 100}%`,
                      height: `${h * 100}%`,
                    }}
                    className={`absolute pointer-events-auto rounded-[2px] transition-colors duration-150 cursor-pointer focus-visible:outline-none ${
                      isActive
                        ? 'border-2 border-[#3B82F6] bg-[#3B82F6]/20 z-20'
                        : isHovered
                          ? 'border border-[#3B82F6] bg-[#3B82F6]/12 z-10'
                          : isModified
                            ? 'border border-[#3B82F6]/70 bg-[#3B82F6]/10'
                            : 'border border-[#3B82F6]/30 hover:border-[#3B82F6]/80 bg-transparent'
                    }`}
                  >
                    {isActive && (
                      <span className="absolute -top-5 left-0 px-1.5 py-0.5 rounded-[3px] bg-[#3B82F6] text-[10px] font-medium text-white whitespace-nowrap leading-none pointer-events-none">
                        {field.label}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Subtle Extracting Indicator */}
        {isExtracting && (
          <div
            data-testid="extracting-overlay"
            className="absolute inset-x-0 top-0 pointer-events-none"
          >
            <div className="h-0.5 w-full bg-[#1C2028] overflow-hidden">
              <div className="h-full w-1/3 bg-[#3B82F6] animate-fieldedit-progress" />
            </div>
            <div className="mt-3 mx-auto w-fit px-3 py-1.5 rounded-md bg-[#12151B]/95 border border-[#242830] text-xs text-[#D8DCE3]">
              Extracting text fields…
            </div>
          </div>
        )}

        {/* Blurred Overlay & Progress During Apply */}
        {isApplying && (
          <div
            data-testid="applying-overlay"
            className="absolute inset-0 bg-[#0B0C0E]/65 backdrop-blur-md flex items-center justify-center p-6 z-30"
          >
            <div className="w-full max-w-[300px] rounded-lg bg-[#121418] border border-[#262B35] p-5">
              <div className="flex items-center justify-between text-sm font-medium text-[#F1F3F5]">
                <span>Applying changes</span>
                <span className="font-mono text-xs text-[#8B93A1]">Rendering</span>
              </div>
              <div className="mt-3 h-1 w-full rounded-full bg-[#1E232C] overflow-hidden">
                <div className="h-full w-1/3 bg-[#3B82F6] animate-fieldedit-progress" />
              </div>
            </div>
          </div>
        )}

        {/* Quiet corner interaction hint */}
        {!isApplying && !isExtracting && (
          <div className="absolute bottom-3 left-4 pointer-events-none hidden sm:flex items-center gap-1.5 text-[11px] text-[#68707D]">
            {tool === 'zoom' ? (
              <>
                <Search className="w-3 h-3" aria-hidden="true" />
                <span>Drag or scroll to zoom</span>
              </>
            ) : (
              <>
                <Hand className="w-3 h-3" aria-hidden="true" />
                <span>Drag to pan · Alt+drag to zoom</span>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
