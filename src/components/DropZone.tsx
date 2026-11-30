import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { FileImage, Upload } from 'lucide-react';
import { Button } from './ui/Button';

interface DropZoneProps {
  onSelectFile: (file: File) => void;
  onLoadSample: () => void;
  disabled?: boolean;
}

export function DropZone({
  onSelectFile,
  onLoadSample,
  disabled = false,
}: DropZoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!disabled) setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (disabled) return;
    const file = e.dataTransfer.files[0];
    if (file) {
      onSelectFile(file);
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onSelectFile(file);
    }
    e.target.value = '';
  };

  return (
    <div className="flex-1 flex items-center justify-center px-4 sm:px-8 py-10">
      <div className="w-full max-w-[760px]">
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          data-testid="upload-dropzone"
          className={`rounded-xl border border-dashed transition-colors duration-150 bg-[#121418] px-6 sm:px-12 py-14 sm:py-20 text-center ${
            isDragging
              ? 'border-[#3B82F6] bg-[#141A24]'
              : 'border-[#2B303B] hover:border-[#3A4150]'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
            onChange={handleFileChange}
            disabled={disabled}
            aria-label="Upload document image"
            className="sr-only"
          />

          <div className="mx-auto w-12 h-12 rounded-lg bg-[#181C23] border border-[#262B35] flex items-center justify-center mb-5">
            <Upload className="w-5 h-5 text-[#949BA6]" aria-hidden="true" />
          </div>

          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#F1F3F5] [text-wrap:balance]">
            Drop a document photo to edit its text
          </h1>

          <p className="mt-2.5 text-sm text-[#8B93A1]">
            JPEG, PNG, WebP, or HEIC · Up to 10 MB · Auto-resized to 2048 px
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <Button
              variant="primary"
              size="md"
              disabled={disabled}
              onClick={() => inputRef.current?.click()}
            >
              Choose image
            </Button>

            <Button
              variant="secondary"
              size="md"
              disabled={disabled}
              onClick={onLoadSample}
            >
              <FileImage className="w-4 h-4 text-[#949BA6]" aria-hidden="true" />
              Try sample image
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
