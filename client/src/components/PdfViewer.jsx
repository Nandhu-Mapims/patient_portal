import { useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Loading } from './ui.jsx';
import { Icon } from './icons.jsx';
import Watermark from './Watermark.jsx';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

// View-only report viewer: pages are drawn onto canvases, so there is no
// browser PDF toolbar (no download / print buttons). This discourages
// casual downloading; it cannot prevent screenshots.
export default function PdfViewer({ url, title, onClose, watermark = true }) {
  const containerRef = useRef(null);
  const [state, setState] = useState({ loading: true, error: null, pages: 0 });

  useEffect(() => {
    let cancelled = false;
    let doc = null;
    const container = containerRef.current;

    async function load() {
      try {
        // The header tells the server this is the portal's viewer (see viewerOnly on the server).
        const res = await fetch(url, { credentials: 'same-origin', headers: { 'X-Portal-Viewer': '1' } });
        if (!res.ok) {
          let message = 'This report could not be opened.';
          try { message = (await res.json()).message || message; } catch { /* not JSON */ }
          throw new Error(message);
        }
        const data = new Uint8Array(await res.arrayBuffer());
        doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
        if (cancelled) return;
        setState({ loading: false, error: null, pages: doc.numPages });
        const width = Math.min(container.clientWidth || 800, 1000);
        for (let n = 1; n <= doc.numPages && !cancelled; n++) {
          const page = await doc.getPage(n);
          const base = page.getViewport({ scale: 1 });
          const ratio = window.devicePixelRatio || 1;
          const viewport = page.getViewport({ scale: (width / base.width) * ratio });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.style.width = `${viewport.width / ratio}px`;
          canvas.className = 'pdf-page';
          canvas.setAttribute('aria-label', `${title}, page ${n} of ${doc.numPages}`);
          container.appendChild(canvas);
          await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        }
      } catch (err) {
        if (!cancelled) setState({ loading: false, error: err.message, pages: 0 });
      }
    }
    load();

    return () => {
      cancelled = true;
      if (container) container.replaceChildren();
      doc?.destroy();
    };
  }, [url, title]);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.classList.add('no-print');
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.classList.remove('no-print');
    };
  }, [onClose]);

  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={title}>
      <div className="viewer-bar">
        <span className="viewer-heading">
          <span className="mini-icon tone-brand"><Icon name="file" size={16} /></span>
          <span className="viewer-title-wrap">
            <strong className="viewer-title">{title}</strong>
            <span className="muted small">View only{state.pages ? ` · ${state.pages} page${state.pages === 1 ? '' : 's'}` : ''}</span>
          </span>
        </span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} autoFocus>
          <Icon name="close" size={16} />
          Close
        </button>
      </div>
      <div className="viewer-body" onContextMenu={(e) => e.preventDefault()} onDragStart={(e) => e.preventDefault()}>
        {state.loading && <Loading label="Opening report…" />}
        {state.error && (
          <div className="state state-error" role="alert">
            <strong>Report not available</strong>
            <span>{state.error}</span>
          </div>
        )}
        <div className="pdf-stage">
          <div ref={containerRef} className="pdf-pages" />
          {watermark && state.pages > 0 && <Watermark />}
        </div>
      </div>
    </div>
  );
}
