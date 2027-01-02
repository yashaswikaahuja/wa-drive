/**
 * Webcam capture for Print Doc on a computer. A phone opens its own camera app through the file
 * input's `capture` attribute, but desktop browsers ignore that attribute, so here the page opens the
 * webcam itself (getUserMedia): a live preview, Take photo (as many as needed, e.g. both sides of an
 * Aadhaar card), then Add. The photos go on as files, like any photo from this computer.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Check, X } from '@phosphor-icons/react';

const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--marigold))] focus-visible:ring-offset-1 focus-visible:ring-offset-[hsl(var(--pt-card))]';

/** True when this device has its own camera app behind `<input capture>` (phones and tablets). */
export function hasNativeCameraInput(): boolean {
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/** What went wrong opening the camera, in words for the operator. */
function cameraProblem(e: unknown): string {
  const name = (e as { name?: string } | null)?.name || '';
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    return 'This page cannot use the camera here. Open the Hub over https.';
  }
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Camera is blocked. Allow the camera for this site in the browser (the camera icon in the address bar), then try again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera found on this computer.';
  if (name === 'NotReadableError' || name === 'AbortError') {
    return 'The camera is in use by another program. Close it and try again.';
  }
  return 'Could not open the camera.';
}

type Shot = { file: File; url: string };

export default function PrintDocCameraModal({
  open,
  onClose,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  onDone: (files: File[]) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const shotsRef = useRef<Shot[]>([]);
  const [shots, setShots] = useState<Shot[]>([]);
  const [problem, setProblem] = useState('');
  const [ready, setReady] = useState(false);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setReady(false);
  }, []);

  const clearShots = useCallback(() => {
    shotsRef.current.forEach((s) => URL.revokeObjectURL(s.url));
    shotsRef.current = [];
    setShots([]);
  }, []);

  // Open the camera while the dialog is open; release it (the camera light goes off) when it closes.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setProblem('');
    (async () => {
      try {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
        const stream = await navigator.mediaDevices.getUserMedia({
          video: deviceId
            ? { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
            : { width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const v = videoRef.current;
        if (v) {
          v.srcObject = stream;
          await v.play().catch(() => {});
        }
        setReady(true);
        // Labels appear only after permission is given, so list the cameras now.
        const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        if (!cancelled) setCameras(all.filter((d) => d.kind === 'videoinput'));
      } catch (e) {
        if (!cancelled) setProblem(cameraProblem(e));
      }
    })();
    return () => {
      cancelled = true;
      stop();
    };
  }, [open, deviceId, stop]);

  // Nothing is kept when the dialog closes.
  useEffect(() => {
    if (!open) {
      clearShots();
      setProblem('');
      setDeviceId('');
    }
  }, [open, clearShots]);
  useEffect(() => () => shotsRef.current.forEach((s) => URL.revokeObjectURL(s.url)), []);

  // Escape closes; Tab stays inside.
  useEffect(() => {
    if (!open) return;
    dialogRef.current?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), select') || [],
      );
      if (!items.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const take = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext('2d')?.drawImage(v, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const n = shotsRef.current.length + 1;
        const file = new File([blob], `camera-${n}.jpg`, { type: 'image/jpeg' });
        const shot = { file, url: URL.createObjectURL(blob) };
        shotsRef.current = [...shotsRef.current, shot];
        setShots(shotsRef.current);
      },
      'image/jpeg',
      0.92,
    );
  };

  const removeShot = (i: number) => {
    const gone = shotsRef.current[i];
    if (gone) URL.revokeObjectURL(gone.url);
    shotsRef.current = shotsRef.current.filter((_, k) => k !== i);
    setShots(shotsRef.current);
  };

  const finish = () => {
    const files = shotsRef.current.map((s) => s.file);
    if (!files.length) return;
    onDone(files);
  };

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-3" data-print-doc-camera="1">
      <button
        type="button"
        aria-label="Close camera"
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 w-full h-full"
        style={{ background: 'hsl(var(--ink) / 0.55)' }}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Camera"
        className="relative w-[min(94vw,640px)] max-h-[94vh] overflow-y-auto rounded-xl p-4 shadow-xl flex flex-col gap-3"
        style={{ background: 'hsl(var(--pt-card))', border: '1px solid hsl(var(--pt-border))', color: 'hsl(var(--pt-ink))' }}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Camera</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close camera"
            data-print-doc-camera-close="1"
            className={`flex items-center justify-center min-h-[40px] min-w-[40px] rounded-lg ${focusRing}`}
          >
            <X size={18} weight="bold" />
          </button>
        </div>

        {problem ? (
          <p role="alert" data-print-doc-camera-problem="1" className="text-sm rounded-md p-3" style={{ background: 'hsl(var(--marigold) / 0.14)' }}>
            {problem}
          </p>
        ) : (
          <div className="relative rounded-lg overflow-hidden bg-black aspect-video">
            <video ref={videoRef} playsInline muted className="w-full h-full object-contain" data-print-doc-camera-video="1" />
            {!ready && (
              <span className="absolute inset-0 grid place-items-center text-xs text-white/80">Opening the camera…</span>
            )}
          </div>
        )}

        {cameras.length > 1 && !problem && (
          <label className="flex flex-col gap-1 text-[11px] font-medium">
            <span>Camera</span>
            <select
              value={deviceId || cameras[0]?.deviceId || ''}
              onChange={(e) => setDeviceId(e.target.value)}
              className={`h-9 text-xs rounded-md border px-2 ${focusRing}`}
              style={{ borderColor: 'hsl(var(--pt-border))', background: 'hsl(var(--pt-card))', color: 'hsl(var(--pt-ink))' }}
            >
              {cameras.map((c, i) => (
                <option key={c.deviceId || i} value={c.deviceId}>{c.label || `Camera ${i + 1}`}</option>
              ))}
            </select>
          </label>
        )}

        {shots.length > 0 && (
          <ul className="flex gap-2 flex-wrap" aria-label="Photos taken" data-print-doc-camera-shots={shots.length}>
            {shots.map((s, i) => (
              <li key={s.url} className="relative">
                <img src={s.url} alt={`Photo ${i + 1}`} className="h-16 w-auto rounded border" style={{ borderColor: 'hsl(var(--pt-border))' }} />
                <button
                  type="button"
                  onClick={() => removeShot(i)}
                  aria-label={`Remove photo ${i + 1}`}
                  className={`absolute -top-2 -right-2 grid place-items-center w-6 h-6 rounded-full ${focusRing}`}
                  style={{ background: 'hsl(var(--pt-card))', border: '1px solid hsl(var(--pt-border))' }}
                >
                  <X size={12} weight="bold" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={take}
            disabled={!ready || !!problem}
            data-print-doc-camera-take="1"
            className={`min-h-[44px] px-4 rounded-md text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-40 ${focusRing}`}
            style={{ background: 'hsl(var(--pt-secondary))', border: '1px solid hsl(var(--pt-border))', color: 'hsl(var(--pt-ink))' }}
          >
            <Camera size={16} /> Take photo
          </button>
          <button
            type="button"
            onClick={finish}
            disabled={!shots.length}
            data-print-doc-camera-add="1"
            className={`min-h-[44px] px-4 rounded-md text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-40 ${focusRing}`}
            style={{ background: 'hsl(var(--pt-marigold))', color: 'hsl(var(--pt-marigold-ink, 24 30% 16%))' }}
          >
            <Check size={16} weight="bold" /> {shots.length > 1 ? `Add ${shots.length} photos` : 'Add photo'}
          </button>
        </div>
      </div>
    </div>
  );
}
