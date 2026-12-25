import { useEffect, useState } from 'react';

/**
 * Draws the WhatsApp link QR in the browser. The link code never leaves the
 * page: the server may send a ready `data:` image, otherwise we encode the raw
 * code locally with `qrcode` (loaded on demand so it stays out of the main bundle).
 */
export function LinkQr({ code, alt, className }: { code: string; alt: string; className?: string }) {
  const [src, setSrc] = useState<string | null>(code.startsWith('data:') ? code : null);

  useEffect(() => {
    if (code.startsWith('data:')) { setSrc(code); return; }
    let alive = true;
    setSrc(null);
    import('qrcode')
      .then((QR) => QR.toDataURL(code, { width: 384, margin: 1, errorCorrectionLevel: 'M' }))
      .then((url) => { if (alive) setSrc(url); })
      .catch(() => { if (alive) setSrc(null); });
    return () => { alive = false; };
  }, [code]);

  if (!src) return <div role="img" aria-label={alt} aria-busy="true" className={className} />;
  return <img src={src} alt={alt} className={className} />;
}
