/**
 * Portal photo — medicine for rejected uploads + wrong framing.
 * Load → Remove BG → Colour → Tone → Frame → traffic lights → Save / Download
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowClockwise, Crop, DownloadSimple, FloppyDisk, Image as ImageIcon,
  MagicWand, UploadSimple, Camera, FolderOpen, Printer, PenNib,
} from '@phosphor-icons/react';
import { api, DrivePicker, printBlob, toast } from './hub';
import { BG_PRESETS, PORTAL_PRESETS, SIGNATURE_PRESETS, type BgPresetId, type PortalPreset } from './bgPresets';
import AspectCropModal from './AspectCropModal';
import { removeBackgroundSmart } from './removeBg';
import {
  applyTone, compositeOnColor, downloadBlob,
  encodeJpegToKb, flipCanvas, loadImageFromFile, rotateCanvas, type ToneAdjust,
} from './imageOps';
import EditablePrintCanvas from './EditablePrintCanvas';

export default function PassportEditor() {
  const [params] = useSearchParams();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const [sourceCanvas, setSourceCanvas] = useState<HTMLCanvasElement | null>(null);
  const [cutoutCanvas, setCutoutCanvas] = useState<HTMLCanvasElement | null>(null);
  const [framedCanvas, setFramedCanvas] = useState<HTMLCanvasElement | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [bgId, setBgId] = useState<BgPresetId>('white');
  const [customHex, setCustomHex] = useState('#ffffff');
  const [tone, setTone] = useState<ToneAdjust>({ brightness: 0, contrast: 5, smooth: 20 });
  const [presetId, setPresetId] = useState<string>('bihar_rtps');
  const [sigPresetId, setSigPresetId] = useState<string>(SIGNATURE_PRESETS[0].id);
  const [phone, setPhone] = useState(params.get('phone') || '');
  const [personName, setPersonName] = useState(params.get('name') || '');
  const [busy, setBusy] = useState<string | null>(null);
  const [exportInfo, setExportInfo] = useState<{ w: number; h: number; kb: number } | null>(null);
  const [lastBlob, setLastBlob] = useState<Blob | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [bgVia, setBgVia] = useState<'server' | 'client' | null>(null);
  const [editMode, setEditMode] = useState<'photo' | 'signature'>('photo');
  const [showPrint, setShowPrint] = useState(false);
  const [drivePickerOpen, setDrivePickerOpen] = useState(false);
  const driveResolveRef = useRef<((c: HTMLCanvasElement | null) => void) | null>(null);

  const onPickDriveForCanvas = (): Promise<HTMLCanvasElement | null> =>
    new Promise((resolve) => {
      driveResolveRef.current = resolve;
      setDrivePickerOpen(true);
    });

  const onDrivePickFile = async (file: File) => {
    setDrivePickerOpen(false);
    try {
      const img = await loadImageFromFile(file);
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || img.width;
      c.height = img.naturalHeight || img.height;
      c.getContext('2d')!.drawImage(img, 0, 0);
      driveResolveRef.current?.(c);
    } catch {
      driveResolveRef.current?.(null);
    } finally {
      driveResolveRef.current = null;
    }
  };

  const preset = useMemo(() => {
    if (editMode === 'signature') {
      return SIGNATURE_PRESETS.find((p) => p.id === sigPresetId) || SIGNATURE_PRESETS[0];
    }
    return PORTAL_PRESETS.find((p) => p.id === presetId) || PORTAL_PRESETS[0];
  }, [presetId, sigPresetId, editMode]);

  const bgHex = useMemo(() => {
    if (bgId === 'custom') return customHex;
    return BG_PRESETS.find((x) => x.id === bgId)?.hex ?? '#ffffff';
  }, [bgId, customHex]);

  const aspect = preset.width / preset.height;

  const setFromImage = async (img: HTMLImageElement) => {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || img.width;
    c.height = img.naturalHeight || img.height;
    c.getContext('2d')!.drawImage(img, 0, 0);
    setSourceCanvas(c);
    setCutoutCanvas(null);
    setFramedCanvas(null);
    setBgVia(null);
    setExportInfo(null);
    setLastBlob(null);
  };

  const onPickFile = async (file: File | null) => {
    if (!file) return;
    try {
      await setFromImage(await loadImageFromFile(file));
      toast.success('Photo loaded — remove background, then frame the face');
    } catch (e: any) {
      toast.error(e.message || 'Load failed');
    }
  };

  useEffect(() => {
    const fileId = params.get('fileId');
    if (!fileId) return;
    let cancelled = false;
    (async () => {
      try {
        setBusy('Loading from Drive…');
        const res = await api.get(`/drive/download/${fileId}`, { responseType: 'blob' });
        if (cancelled) return;
        await setFromImage(await loadImageFromFile(new Blob([res.data])));
      } catch (e: any) {
        toast.error(e.message || 'Drive load failed');
      } finally {
        if (!cancelled) setBusy(null);
      }
    })();
    return () => { cancelled = true; };
  }, [params]);

  const loadLatestWa = async () => {
    try {
      setBusy('Loading latest…');
      const res = await api.get('/drive/files/ws');
      const files = (res.data || []).filter((f: any) => /\.(jpe?g|png|webp)$/i.test(f.fileName || ''));
      if (!files.length) { toast.error('No images in Drive yet'); return; }
      const latest = files[0];
      const dl = await api.get(`/drive/download/${latest.id}`, { responseType: 'blob' });
      await setFromImage(await loadImageFromFile(new Blob([dl.data])));
      if (latest.customerId) setPhone(String(latest.customerId));
      if (latest.customerName) setPersonName(String(latest.customerName));
      toast.success(latest.fileName || 'Loaded');
    } catch (e: any) {
      toast.error(e.message || 'Failed');
    } finally {
      setBusy(null);
    }
  };

  const removeBg = async () => {
    if (!sourceCanvas) return;
    setBusy('Removing background…');
    try {
      const { canvas, via } = await removeBackgroundSmart(sourceCanvas, setBusy);
      setCutoutCanvas(canvas);
      setFramedCanvas(null);
      setBgVia(via);
      toast.success(via === 'server' ? 'Background removed' : 'Background removed (on-device)');
      setCropOpen(true);
    } catch (e: any) {
      toast.error(e.message || 'Remove BG failed');
    } finally {
      setBusy(null);
    }
  };

  /** Working bitmap before frame: cutout+bg+tone, or source+tone (signature: white plate) */
  const buildWorking = useCallback(async (): Promise<HTMLCanvasElement | null> => {
    const base = cutoutCanvas || sourceCanvas;
    if (!base) return null;
    let working: HTMLCanvasElement;
    if (cutoutCanvas) {
      working = await compositeOnColor(cutoutCanvas, bgHex);
    } else if (editMode === 'signature') {
      working = await compositeOnColor(base, '#ffffff');
    } else {
      working = base;
    }
    const t = editMode === 'signature'
      ? { ...tone, contrast: Math.max(tone.contrast, 25), smooth: 0 }
      : tone;
    working = applyTone(working, t);
    return working;
  }, [cutoutCanvas, sourceCanvas, bgHex, tone, editMode]);

  const rebuildPreview = useCallback(async () => {
    const working = await buildWorking();
    if (!working) { setPreviewUrl(null); return; }
    const show = framedCanvas || working;
    setPreviewUrl(show.toDataURL('image/jpeg', 0.92));

    if (framedCanvas) {
      try {
        const { blob, kb } = await encodeJpegToKb(
          framedCanvas,
          preset.maxKb,
          preset.minKb,
        );
        setExportInfo({ w: framedCanvas.width, h: framedCanvas.height, kb: Math.round(kb * 10) / 10 });
        setLastBlob(blob);
      } catch {
        setExportInfo({ w: framedCanvas.width, h: framedCanvas.height, kb: 0 });
      }
    } else {
      setExportInfo(null);
      setLastBlob(null);
    }
  }, [buildWorking, framedCanvas, preset]);

  useEffect(() => { rebuildPreview(); }, [rebuildPreview]);

  // Tone/bg change invalidates frame (operator should re-frame lightly — keep frame if only tone?)
  // Keep framed; rebuild from cutout when applying frame again.
  useEffect(() => {
    // If tone/bg changes after frame, clear frame so checklist stays honest
    setFramedCanvas(null);
  }, [tone, bgId, customHex, cutoutCanvas]);

  const openCrop = async () => {
    if (!sourceCanvas && !cutoutCanvas) return;
    if (editMode === 'photo' && !cutoutCanvas) {
      toast.error('Remove background first — then frame the face');
      return;
    }
    setCropOpen(true);
  };

  const onFrameApply = (framed: HTMLCanvasElement) => {
    setFramedCanvas(framed);
    setCropOpen(false);
    toast.success(editMode === 'signature' ? 'Signature framed' : 'Face framed');
  };

  const handlePrintBlob = async (blob: Blob, paper: '4x6' | 'a4' = '4x6') => {
    const mm = paper === '4x6' ? { w: 152.4, h: 101.6 } : { w: 210, h: 297 };
    printBlob(blob, { widthMm: mm.w, heightMm: mm.h, fileName: `sheet_${paper}.jpg` });
  };

  const handleSaveSheet = async (blob: Blob) => {
    if (!phone.trim()) { toast.error('Enter customer phone before saving sheet'); return; }
    setBusy('Saving sheet…');
    try {
      const fd = new FormData();
      fd.append('file', blob, `sheet_${phone.trim()}.jpg`);
      fd.append('phone', phone.trim());
      fd.append('personName', personName || '');
      fd.append('source', 'photo-editor');
      fd.append('sourceMetadata', JSON.stringify({ type: 'print-sheet' }));
      await api.post('/customers/upload', fd);
      toast.success('Sheet saved to Drive');
    } catch (e: any) {
      toast.error(e.response?.data?.error || e.message || 'Save failed');
    } finally {
      setBusy(null);
    }
  };

  const rotate = (deg: 90 | -90) => {
    if (cutoutCanvas) { setCutoutCanvas(rotateCanvas(cutoutCanvas, deg)); setFramedCanvas(null); }
    else if (sourceCanvas) setSourceCanvas(rotateCanvas(sourceCanvas, deg));
  };
  const flip = () => {
    if (cutoutCanvas) { setCutoutCanvas(flipCanvas(cutoutCanvas, true)); setFramedCanvas(null); }
    else if (sourceCanvas) setSourceCanvas(flipCanvas(sourceCanvas, true));
  };

  const lights = {
    loaded: !!sourceCanvas,
    bg: editMode === 'signature' ? true : !!cutoutCanvas,
    framed: !!framedCanvas,
    size: !!(framedCanvas && exportInfo && exportInfo.w === preset.width && exportInfo.h === preset.height),
    kb: !!(exportInfo && exportInfo.kb > 0 && exportInfo.kb <= preset.maxKb
      && (preset.minKb == null || exportInfo.kb >= preset.minKb)),
  };
  const allGreen = lights.loaded && lights.bg && lights.framed && lights.size && lights.kb;

  const doDownload = () => {
    if (!allGreen || !lastBlob) { toast.error('Fix red lights before download'); return; }
    const safe = (personName || (editMode === 'signature' ? 'sign' : 'photo')).replace(/\s+/g, '_').toLowerCase();
    downloadBlob(lastBlob, `${safe}_${preset.id}_${editMode === 'signature' ? 'sign' : 'photo'}.jpg`);
    toast.success('Downloaded');
  };

  const doSave = async () => {
    if (!allGreen || !lastBlob) { toast.error('Fix red lights before save'); return; }
    if (!phone.trim()) { toast.error('Enter customer phone — Save keeps the file for next visit'); return; }
    setBusy('Saving to customer…');
    try {
      const safe = (personName || (editMode === 'signature' ? 'sign' : 'photo')).replace(/\s+/g, '_').toLowerCase();
      const fileName = `${safe}_${preset.id}_${editMode === 'signature' ? 'sign' : 'photo'}.jpg`;
      const fd = new FormData();
      fd.append('file', lastBlob, fileName);
      fd.append('phone', phone.trim());
      fd.append('personName', personName || '');
      fd.append('source', 'photo-editor');
      fd.append('sourceMetadata', JSON.stringify({ preset: preset.id, mode: editMode, kb: exportInfo?.kb, w: exportInfo?.w, h: exportInfo?.h }));
      await api.post('/customers/upload', fd);
      toast.success(`Saved ${fileName} on server`);
    } catch (e: any) {
      toast.error(e.response?.data?.error || e.message || 'Save failed');
    } finally {
      setBusy(null);
    }
  };

  const Light = ({ ok, label }: { ok: boolean; label: string }) => (
    <li className={`text-xs flex items-center gap-2 ${ok ? 'text-emerald-400' : 'text-amber-400'}`}>
      <span className={`w-2 h-2 rounded-full ${ok ? 'bg-emerald-400' : 'bg-amber-400'}`} />
      {label} {ok ? '✓' : ''}
    </li>
  );

  // Working canvas for crop modal (composited)
  const [cropSource, setCropSource] = useState<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (!cropOpen) return;
    buildWorking().then(setCropSource);
  }, [cropOpen, buildWorking]);

  return (
    <div className="flex flex-col lg:flex-row gap-4 p-3 md:p-4 h-full min-h-0">
      <div className="w-full lg:w-[22rem] shrink-0 space-y-3 overflow-y-auto">
        <div>
          <h1 className="text-base font-semibold">Photo Editor</h1>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
            Edit once → portal JPG and/or print sheet → Save
          </p>
        </div>

        <div className="flex rounded-lg border overflow-hidden" style={{ borderColor: 'var(--border)' }}>
          <button
            type="button"
            className={`flex-1 text-xs py-2.5 flex items-center justify-center gap-1 ${editMode === 'photo' ? 'bg-[hsl(27_95%_55%/0.2)] font-semibold' : ''}`}
            onClick={() => { setEditMode('photo'); setFramedCanvas(null); setShowPrint(false); }}
          >
            <ImageIcon size={14} /> Photo
          </button>
          <button
            type="button"
            className={`flex-1 text-xs py-2.5 flex items-center justify-center gap-1 ${editMode === 'signature' ? 'bg-[hsl(27_95%_55%/0.2)] font-semibold' : ''}`}
            onClick={() => { setEditMode('signature'); setFramedCanvas(null); setShowPrint(false); setTone((t) => ({ ...t, contrast: 30, smooth: 0 })); }}
          >
            <PenNib size={14} /> Signature
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary text-xs flex items-center gap-1.5" onClick={() => fileInputRef.current?.click()}>
            <UploadSimple size={14} /> Upload
          </button>
          <button type="button" className="btn-secondary text-xs flex items-center gap-1.5" onClick={() => cameraInputRef.current?.click()}>
            <Camera size={14} /> Camera
          </button>
          <button type="button" className="btn-secondary text-xs flex items-center gap-1.5" onClick={loadLatestWa}>
            <FolderOpen size={14} /> Latest WA
          </button>
          <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => onPickFile(e.target.files?.[0] || null)} />
          <input ref={cameraInputRef} type="file" accept="image/*" capture="user" className="hidden" onChange={(e) => onPickFile(e.target.files?.[0] || null)} />
        </div>

        {editMode === 'photo' && (
          <div className="card space-y-2">
            <p className="text-[11px] uppercase tracking-wider text-gray-500">Job preset</p>
            <PresetGrid presets={PORTAL_PRESETS} selected={presetId} onPick={(id) => { setPresetId(id); setFramedCanvas(null); }} />
            <p className="text-[10px] text-[var(--muted-foreground)]">SSC takes the photo live in its form. Use Signature for SSC.</p>
          </div>
        )}
        {editMode === 'signature' && (
          <div className="card space-y-2">
            <p className="text-[11px] uppercase tracking-wider text-gray-500">Signature preset</p>
            <PresetGrid presets={SIGNATURE_PRESETS} selected={sigPresetId} onPick={(id) => { setSigPresetId(id); setFramedCanvas(null); }} />
            <p className="text-[10px] text-[var(--muted-foreground)] leading-relaxed">
              Load a photo of the signature → boost contrast → frame tightly → Save as portal sign JPG.
            </p>
          </div>
        )}

        {editMode === 'photo' && (
          <div className="card space-y-2">
            <p className="text-[11px] uppercase tracking-wider text-gray-500">1. Background</p>
            <button
              type="button"
              disabled={!sourceCanvas || !!busy}
              onClick={removeBg}
              className="btn-primary w-full text-sm flex items-center justify-center gap-2 py-2.5"
            >
              <MagicWand size={16} /> Remove background
            </button>
            {bgVia && <p className="text-[10px] text-[var(--muted-foreground)]">via {bgVia}</p>}
            <div className="grid grid-cols-4 gap-1.5">
              {BG_PRESETS.filter((p) => p.id !== 'custom').map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={!cutoutCanvas && p.id !== 'transparent'}
                  onClick={() => setBgId(p.id)}
                  className="rounded-lg border px-1 py-2 text-[10px] disabled:opacity-40"
                  style={{
                    borderColor: bgId === p.id ? 'hsl(27 95% 55%)' : 'var(--border)',
                    background: p.hex
                      ? p.hex
                      : 'repeating-conic-gradient(#ccc 0% 25%, #fff 0% 50%) 50% / 8px 8px',
                    color: ['black', 'navy', 'green', 'red'].includes(p.id) ? '#fff' : '#222',
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
              <input type="color" value={customHex} onChange={(e) => { setCustomHex(e.target.value); setBgId('custom'); }} className="w-8 h-8 rounded cursor-pointer border-0" />
              Custom colour
            </label>
          </div>
        )}

        <div className="card space-y-2">
          <p className="text-[11px] uppercase tracking-wider text-gray-500">2. Tone & frame</p>
          <label className="block text-xs">Brightness
            <input type="range" min={-40} max={40} value={tone.brightness} onChange={(e) => setTone({ ...tone, brightness: +e.target.value })} className="w-full" />
          </label>
          <label className="block text-xs">Contrast
            <input type="range" min={-40} max={40} value={tone.contrast} onChange={(e) => setTone({ ...tone, contrast: +e.target.value })} className="w-full" />
          </label>
          <label className="block text-xs">Light polish
            <input type="range" min={0} max={80} value={tone.smooth} onChange={(e) => setTone({ ...tone, smooth: +e.target.value })} className="w-full" />
          </label>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary text-xs flex-1" onClick={() => rotate(-90)} disabled={!sourceCanvas}>
              <ArrowClockwise size={14} className="-scale-x-100 inline" />
            </button>
            <button type="button" className="btn-secondary text-xs flex-1" onClick={() => rotate(90)} disabled={!sourceCanvas}>
              <ArrowClockwise size={14} className="inline" />
            </button>
            <button type="button" className="btn-secondary text-xs flex-1" onClick={flip} disabled={!sourceCanvas}>Flip</button>
          </div>
          <button
            type="button"
            className="btn-primary w-full text-sm flex items-center justify-center gap-2 py-2.5"
            onClick={openCrop}
            disabled={editMode === 'photo' ? !cutoutCanvas : !sourceCanvas}
          >
            <Crop size={16} /> {editMode === 'signature' ? 'Frame signature' : 'Frame face'} ({preset.width}×{preset.height})
          </button>
        </div>

        <div className="card space-y-2">
          <p className="text-[11px] uppercase tracking-wider text-gray-500">Traffic lights</p>
          <ul className="space-y-1.5">
            <Light ok={lights.loaded} label="Loaded" />
            {editMode === 'photo' && <Light ok={lights.bg} label="Background removed" />}
            <Light ok={lights.framed} label={editMode === 'signature' ? 'Signature framed' : 'Face framed'} />
            <Light ok={lights.size} label={`Size ${preset.width}×${preset.height}${exportInfo ? ` (${exportInfo.w}×${exportInfo.h})` : ''}`} />
            <Light ok={lights.kb} label={`KB ≤ ${preset.maxKb}${exportInfo ? ` (now ${exportInfo.kb})` : ''}`} />
          </ul>
        </div>

        {framedCanvas && editMode === 'photo' && (
          <div className="card space-y-2">
            <p className="text-[11px] uppercase tracking-wider text-gray-500">Print sheet (same session)</p>
            <button
              type="button"
              className="btn-primary w-full text-sm flex items-center justify-center gap-2 py-2.5"
              onClick={() => setShowPrint(true)}
            >
              <Printer size={16} /> Open print canvas
            </button>
            <p className="text-[10px] text-[var(--muted-foreground)]">
              Drag / add / remove cells · free copy count · mixed photos
            </p>
          </div>
        )}

        <div className="card space-y-2">
          <p className="text-[11px] uppercase tracking-wider text-gray-500">Save for customer</p>
          <input className="input-field text-sm w-full" placeholder="Customer phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <input className="input-field text-sm w-full" placeholder="Name (filename)" value={personName} onChange={(e) => setPersonName(e.target.value)} />
          <div className="flex gap-2">
            <button type="button" className="btn-primary flex-1 text-sm flex items-center justify-center gap-1.5 py-2.5" onClick={doSave} disabled={!allGreen || !!busy}>
              <FloppyDisk size={16} /> Save
            </button>
            <button type="button" className="btn-secondary flex-1 text-sm flex items-center justify-center gap-1.5 py-2.5" onClick={doDownload} disabled={!allGreen}>
              <DownloadSimple size={16} /> Download
            </button>
          </div>
          {!allGreen && <p className="text-[10px] text-amber-400">All lights must be green before Save / Download.</p>}
        </div>

        {busy && <p className="text-xs text-[var(--muted-foreground)] animate-pulse">{busy}</p>}
      </div>

      <div className="flex-1 min-h-[320px] card flex items-center justify-center bg-[var(--card)] relative overflow-auto">
        {showPrint && framedCanvas ? (
          <div className="w-full h-full p-2 flex flex-col">
            <button type="button" className="absolute top-3 left-3 z-10 text-xs btn-secondary py-1 px-2" onClick={() => setShowPrint(false)}>
              ← Photo
            </button>
            <EditablePrintCanvas
              primary={framedCanvas}
              initCount={8}
              onPrint={handlePrintBlob}
              onSave={handleSaveSheet}
              onPickDrive={onPickDriveForCanvas}
            />
          </div>
        ) : previewUrl ? (
          <img
            src={previewUrl}
            alt="Preview"
            className="max-h-full max-w-full object-contain rounded shadow-lg"
            style={{ aspectRatio: framedCanvas ? `${preset.width}/${preset.height}` : undefined, background: editMode === 'signature' ? '#fff' : (bgHex || '#fff') }}
          />
        ) : (
          <div className="text-center text-[var(--muted-foreground)] px-6">
            <ImageIcon size={40} className="mx-auto mb-2 opacity-40" />
            <p className="text-sm">
              {editMode === 'signature'
                ? 'Load signature photo → Frame → Save'
                : 'Load selfie → Remove BG → Frame → Save or Print sheet'}
            </p>
          </div>
        )}
        {allGreen && !showPrint && (
          <span className="absolute top-3 right-3 text-[10px] uppercase tracking-wider bg-emerald-500/20 text-emerald-300 px-2 py-1 rounded-full">
            {editMode === 'signature' ? 'Sign ready' : 'Portal ready'}
          </span>
        )}
      </div>

      <AspectCropModal
        open={cropOpen}
        source={cropSource}
        aspect={aspect}
        targetW={preset.width}
        targetH={preset.height}
        onApply={onFrameApply}
        onClose={() => setCropOpen(false)}
      />

      <DrivePicker
        open={drivePickerOpen}
        onClose={() => { setDrivePickerOpen(false); driveResolveRef.current?.(null); driveResolveRef.current = null; }}
        onPick={onDrivePickFile}
      />
    </div>
  );
}

function PresetGrid({ presets, selected, onPick }: {
  presets: PortalPreset[];
  selected: string;
  onPick: (id: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-1.5">
      {presets.map((p) => (
        <button
          key={p.id}
          type="button"
          data-preset-id={p.id}
          onClick={() => onPick(p.id)}
          className="rounded-lg border px-2 py-2 text-left text-[11px] leading-snug"
          title={p.checked ? `Rule checked ${p.checked}` : undefined}
          style={{
            borderColor: selected === p.id ? 'hsl(27 95% 55%)' : 'var(--border)',
            background: selected === p.id ? 'hsl(27 95% 55% / 0.12)' : 'transparent',
          }}
        >
          <span className="font-semibold block">{p.label}</span>
          <span className="opacity-70">{p.note}</span>
        </button>
      ))}
    </div>
  );
}
