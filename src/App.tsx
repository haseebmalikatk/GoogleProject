import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ApiErrorCode,
  DocumentFace,
  DocumentLayout,
  ExtractedField,
  RenderMode,
} from '../shared/contracts';
import { ActionBar } from './components/ActionBar';
import { DropZone } from './components/DropZone';
import { FieldList } from './components/FieldList';
import { ImageViewport } from './components/ImageViewport';
import { Toast, type ToastMessage } from './components/ui/Toast';
import {
  ApiClientError,
  applyDocumentEdits,
  extractDocumentFields,
  getResultDownloadUrl,
} from './lib/api';
import {
  ClientImageError,
  createSampleDocumentFile,
  prepareImageForUpload,
  type PreparedImage,
} from './lib/image-resize';

type WorkspaceStage = 'idle' | 'extracting' | 'ready' | 'applying';

interface DocumentSession {
  docId: string;
  width: number;
  height: number;
  layout: DocumentLayout;
  face: DocumentFace;
  fields: ExtractedField[];
}

export default function App() {
  const [stage, setStage] = useState<WorkspaceStage>('idle');
  const [prepared, setPrepared] = useState<PreparedImage | null>(null);
  const [session, setSession] = useState<DocumentSession | null>(null);
  const [editedValues, setEditedValues] = useState<Record<string, string>>({});
  const [renderMode, setRenderMode] = useState<RenderMode>('inpaint');
  const [activeFieldKey, setActiveFieldKey] = useState<string | null>(null);
  const [hoveredFieldKey, setHoveredFieldKey] = useState<string | null>(null);
  const [resultImageUrl, setResultImageUrl] = useState<string | null>(null);
  const [resultId, setResultId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const lastRetryActionRef = useRef<(() => Promise<void>) | null>(null);

  const showError = useCallback(
    (code: ApiErrorCode, message: string, retryable = false) => {
      setToast({ id: Date.now(), code, message, retryable });
    },
    [],
  );

  const runExtraction = useCallback(
    async (img: PreparedImage) => {
      setPrepared(img);
      setSession(null);
      setEditedValues({});
      setResultImageUrl(null);
      setResultId(null);
      setActiveFieldKey(null);
      setToast(null);
      setStage('extracting');

      lastRetryActionRef.current = () => runExtraction(img);

      try {
        const res = await extractDocumentFields(img.base64, img.mimeType);
        const initialValues: Record<string, string> = {};
        for (const field of res.fields) {
          initialValues[field.key] = field.value;
        }
        setSession({
          docId: res.docId,
          width: res.width || img.width,
          height: res.height || img.height,
          layout: res.layout,
          face: res.face,
          fields: res.fields,
        });
        setEditedValues(initialValues);
        setStage('ready');
      } catch (err) {
        setStage('idle');
        setPrepared(null);
        if (err instanceof ApiClientError) {
          showError(err.code, err.message, err.retryable);
        } else {
          showError('INTERNAL_ERROR', 'Failed to extract fields from the image.', true);
        }
      }
    },
    [showError],
  );

  const handleSelectFile = useCallback(
    async (file: File) => {
      setToast(null);
      try {
        const img = await prepareImageForUpload(file);
        await runExtraction(img);
      } catch (err) {
        if (err instanceof ClientImageError) {
          showError(err.code, err.message, false);
        } else {
          showError('CORRUPT_IMAGE', 'Could not read the selected image file.', false);
        }
      }
    },
    [runExtraction, showError],
  );

  const handleLoadSample = useCallback(async () => {
    setToast(null);
    try {
      const sampleFile = await createSampleDocumentFile();
      await handleSelectFile(sampleFile);
    } catch {
      showError('INTERNAL_ERROR', 'Unable to prepare sample document image.', false);
    }
  }, [handleSelectFile, showError]);

  const handleApply = useCallback(async () => {
    if (!session || stage !== 'ready') return;

    setToast(null);
    setStage('applying');

    const payloadFields = session.fields.map((field) => ({
      key: field.key,
      label: field.label,
      value: editedValues[field.key] ?? field.value,
      bbox: field.bbox,
    }));

    lastRetryActionRef.current = async () => {
      await handleApply();
    };

    try {
      const res = await applyDocumentEdits({
        docId: session.docId,
        fields: payloadFields,
        renderMode,
      });
      setResultImageUrl(`data:image/png;base64,${res.image}`);
      setResultId(res.resultId);
      setStage('ready');
    } catch (err) {
      setStage('ready');
      if (err instanceof ApiClientError) {
        showError(err.code, err.message, err.retryable);
      } else {
        showError('UPSTREAM_ERROR', 'Failed to render edited image.', true);
      }
    }
  }, [editedValues, renderMode, session, showError, stage]);

  const handleReset = useCallback(() => {
    if (!session) return;
    const restored: Record<string, string> = {};
    for (const field of session.fields) {
      restored[field.key] = field.value;
    }
    setEditedValues(restored);
    setToast(null);
  }, [session]);

  const handleDownload = useCallback(() => {
    if (!resultImageUrl && !resultId) return;
    const anchor = document.createElement('a');
    anchor.href = resultImageUrl ?? (resultId ? getResultDownloadUrl(resultId) : '');
    const stem = prepared?.originalName.replace(/\.[^.]+$/, '') || 'fieldedit';
    anchor.download = `${stem}-edited.png`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }, [prepared?.originalName, resultId, resultImageUrl]);

  const handleStartOver = useCallback(() => {
    setStage('idle');
    setPrepared(null);
    setSession(null);
    setEditedValues({});
    setActiveFieldKey(null);
    setHoveredFieldKey(null);
    setResultImageUrl(null);
    setResultId(null);
    setToast(null);
    lastRetryActionRef.current = null;
  }, []);

  const hasModifications = useMemo(() => {
    if (!session) return false;
    return session.fields.some(
      (field) => (editedValues[field.key] ?? field.value) !== field.value,
    );
  }, [editedValues, session]);

  const modifiedCount = useMemo(() => {
    if (!session) return 0;
    return session.fields.filter(
      (field) => (editedValues[field.key] ?? field.value) !== field.value,
    ).length;
  }, [editedValues, session]);

  // Global keyboard shortcuts: Cmd/Ctrl+Enter to apply, Escape to dismiss toast or clear focus
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        if (stage === 'ready' && session && session.fields.length > 0) {
          e.preventDefault();
          void handleApply();
        }
      } else if (e.key === 'Escape') {
        if (toast) {
          setToast(null);
        } else if (activeFieldKey) {
          setActiveFieldKey(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeFieldKey, handleApply, session, stage, toast]);

  const showWorkspace = stage !== 'idle' && prepared !== null;

  return (
    <div
      data-stage={stage}
      className="min-h-screen lg:h-screen flex flex-col bg-[#0B0C0E] text-[#F1F3F5] lg:overflow-hidden"
    >
      {/* Clean single-row Top Bar */}
      <header className="h-14 px-4 sm:px-6 border-b border-[#1D2129] bg-[#0B0C0E] flex items-center justify-between gap-6 shrink-0">
        <span className="font-display text-[15px] font-semibold tracking-tight text-[#F1F3F5] whitespace-nowrap shrink-0">
          FieldEdit
        </span>

        {session ? (
          <div className="flex items-center gap-2 text-xs text-[#8B93A1] truncate">
            <span className="font-mono tabular-nums text-[#C8CDD6]">
              {session.width} × {session.height}
            </span>
            <span aria-hidden="true">·</span>
            <span className="capitalize hidden sm:inline">{session.layout}</span>
            <span aria-hidden="true" className="hidden sm:inline">
              ·
            </span>
            <span className="capitalize hidden sm:inline">{session.face}</span>
            <span aria-hidden="true" className="hidden sm:inline">
              ·
            </span>
            <span className="tabular-nums">
              {session.fields.length} {session.fields.length === 1 ? 'field' : 'fields'}
            </span>
            {modifiedCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#60A5FA] tabular-nums">
                  {modifiedCount} edited
                </span>
              </>
            )}
          </div>
        ) : prepared ? (
          <div className="text-xs text-[#8B93A1] truncate">{prepared.originalName}</div>
        ) : (
          <div className="text-xs text-[#68707D] hidden sm:block">
            Tab to step fields · ⌘↵ to apply
          </div>
        )}
      </header>

      <main className="flex-1 flex flex-col min-h-0">
        {!showWorkspace ? (
          <DropZone
            onSelectFile={(file) => void handleSelectFile(file)}
            onLoadSample={() => void handleLoadSample()}
          />
        ) : (
          <div className="flex-1 grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_minmax(380px,0.85fr)] min-h-0 lg:overflow-hidden">
            <ImageViewport
              originalImageUrl={prepared.previewDataUrl}
              editedImageUrl={resultImageUrl}
              fields={session?.fields ?? []}
              editedValues={editedValues}
              activeFieldKey={activeFieldKey}
              hoveredFieldKey={hoveredFieldKey}
              isExtracting={stage === 'extracting'}
              isApplying={stage === 'applying'}
              onSelectField={setActiveFieldKey}
              onHoverField={setHoveredFieldKey}
            />

            <div className="flex flex-col min-h-0 bg-[#0B0C0E] lg:overflow-hidden">
              <FieldList
                fields={session?.fields ?? []}
                values={editedValues}
                activeFieldKey={activeFieldKey}
                hoveredFieldKey={hoveredFieldKey}
                isExtracting={stage === 'extracting'}
                isApplying={stage === 'applying'}
                onChangeValue={(key, val) =>
                  setEditedValues((prev) => ({ ...prev, [key]: val }))
                }
                onFocusField={setActiveFieldKey}
                onHoverField={setHoveredFieldKey}
              />

              <ActionBar
                renderMode={renderMode}
                onRenderModeChange={setRenderMode}
                onApply={() => void handleApply()}
                onReset={handleReset}
                onDownload={handleDownload}
                onStartOver={handleStartOver}
                isBusy={stage === 'extracting' || stage === 'applying'}
                isApplying={stage === 'applying'}
                hasFields={(session?.fields.length ?? 0) > 0}
                hasModifications={hasModifications}
                canDownload={Boolean(resultImageUrl || resultId)}
              />
            </div>
          </div>
        )}
      </main>

      <Toast
        toast={toast}
        onDismiss={() => setToast(null)}
        onRetry={
          toast?.retryable && lastRetryActionRef.current
            ? () => {
                const retry = lastRetryActionRef.current;
                setToast(null);
                if (retry) void retry();
              }
            : undefined
        }
      />
    </div>
  );
}
