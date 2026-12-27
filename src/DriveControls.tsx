import {useEffect, useRef, useState, type ChangeEvent, type FormEvent} from 'react';
import {
  connectGoogleDrive,
  fetchGoogleDriveStatus,
  uploadProfileDocument,
  uploadProfilePhoto,
  validateProfileDocumentFile,
  validateProfilePhotoFile,
  type GoogleDriveStatus
} from './api';
import {ErrorText} from './Auth';

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function DriveControls({
  connect = false,
  mode,
  connectedNotice = false,
  onUploaded
}: {
  connect?: boolean;
  mode?: 'connect' | 'photo' | 'document';
  connectedNotice?: boolean;
  onUploaded?: (blobUrl?: string) => void;
}) {
  const effectiveMode: 'connect' | 'photo' | 'document' =
    mode ?? (connect ? 'connect' : 'photo');
  const isDocMode = effectiveMode === 'document';

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [driveStatus, setDriveStatus] = useState<GoogleDriveStatus | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedMime, setSelectedMime] = useState('');
  const [docLabel, setDocLabel] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (effectiveMode !== 'connect') return;
    let active = true;
    fetchGoogleDriveStatus()
      .then(result => {
        if (active) setDriveStatus(result);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [effectiveMode, connectedNotice]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0] || null;
    setError('');
    setStatusMessage('');
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl('');
    }
    if (!file) {
      setSelectedFile(null);
      setSelectedMime('');
      return;
    }
    try {
      const detected = isDocMode
        ? await validateProfileDocumentFile(file)
        : await validateProfilePhotoFile(file);
      setSelectedFile(file);
      setSelectedMime(detected);
      if (detected !== 'application/pdf') {
        setPreviewUrl(URL.createObjectURL(file));
      }
    } catch (cause) {
      setSelectedFile(null);
      setSelectedMime('');
      if (inputRef.current) inputRef.current.value = '';
      setError(
        cause instanceof Error
          ? cause.message
          : isDocMode
          ? 'Choose a PDF, JPEG, or PNG document up to 10 MB.'
          : 'Choose a JPEG or PNG photo up to 5 MB.'
      );
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError('');
    setStatusMessage('');

    if (effectiveMode === 'connect') {
      setBusy(true);
      try {
        const {url} = await connectGoogleDrive();
        window.location.assign(url);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Drive request failed.');
      } finally {
        setBusy(false);
      }
      return;
    }

    const file = selectedFile || inputRef.current?.files?.[0] || null;
    if (!file) {
      setError(
        isDocMode
          ? 'Choose a PDF, JPEG, or PNG document up to 10 MB.'
          : 'Choose a JPEG or PNG photo up to 5 MB.'
      );
      return;
    }

    setBusy(true);
    try {
      const result = isDocMode
        ? await uploadProfileDocument(file, docLabel)
        : await uploadProfilePhoto(file);
      const uploadedBlobUrl = !isDocMode ? URL.createObjectURL(file) : undefined;
      setStatusMessage(result.message);
      setSelectedFile(null);
      setSelectedMime('');
      setDocLabel('');
      if (inputRef.current) inputRef.current.value = '';
      onUploaded?.(uploadedBlobUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Drive request failed.');
    } finally {
      setBusy(false);
    }
  }

  if (effectiveMode === 'connect') {
    const isConnected = connectedNotice || Boolean(driveStatus?.connected);
    const missingSecret = Boolean(driveStatus && !driveStatus.configured);
    const savedTokenWaiting = Boolean(missingSecret && driveStatus?.hasStoredToken);

    return (
      <form className="drive-controls-form" onSubmit={submit}>
        <div className="drive-connector-actions">
          <button className="button primary small" type="submit" disabled={busy || missingSecret}>
            {busy
              ? 'Connecting Drive…'
              : isConnected
              ? 'Reconnect Google Drive'
              : 'Connect Drive for profile photos'}
          </button>
          {isConnected && (
            <span className="drive-status-badge verified" role="status">
              ✓ Google Drive connected
            </span>
          )}
          {savedTokenWaiting && (
            <span className="drive-status-badge" role="status">
              Saved token preserved · Add GOOGLE_DRIVE_CLIENT_SECRET once
            </span>
          )}
          {missingSecret && !savedTokenWaiting && (
            <span className="drive-status-badge" role="status">
              Awaiting Worker secret setup
            </span>
          )}
        </div>
        <ErrorText message={error} />
      </form>
    );
  }

  return (
    <form className="drive-controls-form" onSubmit={submit}>
      {isDocMode && (
        <label className="drive-file-label">
          Document label (optional)
          <input
            type="text"
            name="docLabel"
            maxLength={40}
            value={docLabel}
            onChange={e => setDocLabel(e.currentTarget.value)}
            placeholder="e.g. Aadhaar, PAN, Address proof"
            disabled={busy}
          />
        </label>
      )}

      <label className="drive-file-label">
        {isDocMode
          ? 'Document file (PDF, JPEG, or PNG, max 10 MB)'
          : 'Profile photo (JPEG or PNG, max 5 MB)'}
        <input
          ref={inputRef}
          name={isDocMode ? 'document' : 'photo'}
          type="file"
          accept={
            isDocMode
              ? 'application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png'
              : 'image/jpeg,image/png,.jpg,.jpeg,.png'
          }
          onChange={onFileChange}
          disabled={busy}
        />
      </label>

      {(previewUrl || (isDocMode && selectedFile)) && (
        <div className="drive-photo-preview">
          {previewUrl ? (
            <img
              src={previewUrl}
              alt={isDocMode ? 'Selected document preview' : 'Selected profile photo preview'}
            />
          ) : (
            <span className="drive-doc-badge" aria-hidden="true">
              {selectedMime === 'application/pdf' ? 'PDF' : 'DOC'}
            </span>
          )}
          <div>
            <strong>{selectedFile ? selectedFile.name : isDocMode ? 'Uploaded document' : 'Uploaded photo'}</strong>
            <small>
              {selectedFile
                ? `${formatFileSize(selectedFile.size)} · Ready to upload`
                : 'Uploaded to Google Drive'}
            </small>
          </div>
        </div>
      )}

      <div className="drive-connector-actions">
        <button
          className="button primary"
          type="submit"
          disabled={busy || !selectedFile}
        >
          {busy
            ? isDocMode
              ? 'Uploading document…'
              : 'Uploading photo…'
            : isDocMode
            ? 'Upload document'
            : 'Upload photo'}
        </button>
      </div>

      <ErrorText message={error} />
      {statusMessage && (
        <p role="status" className="drive-upload-status">
          {statusMessage}
        </p>
      )}
    </form>
  );
}
