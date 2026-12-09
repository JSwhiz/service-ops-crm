'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { getPdfCanvasScale, getPdfPageAt, getPdfPageWidth, type PdfReadingLayout } from './pdf-reading-layout';
import styles from './file-viewer.module.css';

type ElementRef = React.RefObject<HTMLDivElement | null>;

function useNearPdfPages(root: ElementRef, list: ElementRef, count: number, margin: string) {
  const [near, setNear] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    const scroll = root.current;
    const slots = list.current;
    if (!scroll || !slots || !count) return;
    const observer = new IntersectionObserver(entries => {
      setNear(previous => {
        const next = new Set(previous);
        for (const entry of entries) {
          const number = Number(entry.target.getAttribute('data-pdf-page'));
          if (entry.isIntersecting) next.add(number);
          else next.delete(number);
        }
        return next;
      });
    }, { root: scroll, rootMargin: margin });
    for (const slot of slots.children) observer.observe(slot);
    return () => observer.disconnect();
  }, [root, list, count, margin]);

  return near;
}

function PdfReadingCanvas({ pdf, number, width, thumbnail = false }: { pdf: PDFDocumentProxy; number: number; width: number; thumbnail?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pageText, setPageText] = useState('');
  const [renderFailed, setRenderFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    let render: RenderTask | undefined;
    let page: PDFPageProxy | undefined;
    const timeout = window.setTimeout(() => {
      active = false;
      render?.cancel();
      setRenderFailed(true);
    }, 45_000);

    const paint = async () => {
      const target = canvasRef.current;
      try {
        page = await pdf.getPage(number);
        if (!active || !target) return;
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: width / base.width });
        const scale = getPdfCanvasScale(viewport.width, viewport.height, thumbnail ? 1 : window.devicePixelRatio || 1);
        // Paint off the DOM first so a cancelled resize cannot race on the visible canvas.
        const buffer = document.createElement('canvas');
        buffer.width = Math.max(1, Math.floor(viewport.width * scale));
        buffer.height = Math.max(1, Math.floor(viewport.height * scale));
        render = page.render({ canvas: buffer, viewport, transform: scale === 1 ? undefined : [scale, 0, 0, scale, 0, 0] });
        await render.promise;
        if (!active) return;
        target.width = buffer.width;
        target.height = buffer.height;
        target.getContext('2d')?.drawImage(buffer, 0, 0);
        setRenderFailed(false);
        if (!thumbnail) {
          const content = await page.getTextContent().catch(() => null);
          if (active) setPageText(content?.items.flatMap(item => 'str' in item ? [item.str] : []).join(' ') ?? '');
        }
      } catch {
        if (active) setRenderFailed(true);
      } finally {
        window.clearTimeout(timeout);
        page?.cleanup();
      }
    };

    void paint();
    return () => {
      active = false;
      window.clearTimeout(timeout);
      render?.cancel();
    };
  }, [pdf, number, width, thumbnail, retry]);

  return <>
    <canvas ref={canvasRef} hidden={renderFailed} aria-hidden="true" />
    {!thumbnail && (renderFailed
      ? <button className={styles.pdfRetryPage} type="button" onClick={() => setRetry(value => value + 1)}>Открыть страницу ещё раз</button>
      : <span className={styles.pdfAccessibleText}>{pageText}</span>)}
  </>;
}

function usePdfPageAspect(pdf: PDFDocumentProxy, number: number, enabled: boolean, fallback: number) {
  const [aspect, setAspect] = useState<number>();
  useEffect(() => {
    if (!enabled || aspect) return;
    let active = true;
    void pdf.getPage(number).then(page => {
      const size = page.getViewport({ scale: 1 });
      if (active && size.width && size.height) setAspect(size.width / size.height);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [pdf, number, enabled, aspect]);
  return aspect ?? fallback;
}

function PdfReadingPage({ pdf, number, layout, width, height, zoom, estimatedAspect, render }: {
  pdf: PDFDocumentProxy; number: number; layout: PdfReadingLayout; width: number; height: number; zoom: number;
  estimatedAspect: number; render: boolean;
}) {
  const aspect = usePdfPageAspect(pdf, number, render, estimatedAspect);
  const pageWidth = getPdfPageWidth(layout, width, height, aspect, zoom);
  return <div className={styles.pdfReadingPage} data-pdf-page={number} style={{ width: pageWidth, aspectRatio: aspect }} role="group"
    aria-label={`${layout === 'slides' ? 'Слайд' : 'Страница'} ${number} из ${pdf.numPages}`}>
    {render && width > 0 ? <PdfReadingCanvas pdf={pdf} number={number} width={pageWidth} /> : null}
  </div>;
}

function PdfReadingThumb({ pdf, number, current, estimatedAspect, render, onSelect, slides }: {
  pdf: PDFDocumentProxy; number: number; current: boolean; estimatedAspect: number; render: boolean; onSelect: () => void; slides: boolean;
}) {
  const aspect = usePdfPageAspect(pdf, number, render, estimatedAspect);
  return <button type="button" className={styles.pdfThumbnail} data-pdf-page={number} aria-current={current ? 'page' : undefined}
    aria-label={`${slides ? 'Слайд' : 'Страница'} ${number}`} tabIndex={current ? 0 : -1} onClick={onSelect}>
    <span className={styles.pdfThumbnailImage} style={{ aspectRatio: aspect }}>
      {render ? <PdfReadingCanvas pdf={pdf} number={number} width={112} thumbnail /> : null}
    </span>
    <span aria-hidden="true">{number}</span>
  </button>;
}

export function PdfReadingPane({ pdf, layout, page, zoom, onPageChange, navigation, onNavigate }: {
  pdf: PDFDocumentProxy; layout: PdfReadingLayout; page: number; zoom: number; onPageChange: (page: number) => void;
  navigation: { page: number; key: number } | null; onNavigate: (page: number) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const thumbsRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [railShown, setRailShown] = useState(layout !== 'word');
  const compactRail = useRef<boolean | null>(null);
  const slides = layout === 'slides';
  const estimatedAspect = usePdfPageAspect(pdf, 1, true, slides ? 16 / 9 : 0.707);
  const numbers = React.useMemo(() => Array.from({ length: pdf.numPages }, (_, index) => index + 1), [pdf.numPages]);
  const nearPages = useNearPdfPages(scrollRef, pagesRef, slides ? 0 : pdf.numPages, '260px 0px');
  const nearThumbs = useNearPdfPages(railRef, thumbsRef, railShown ? pdf.numPages : 0, '96px');
  const jump = useRef(navigation);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const resize = () => {
      setViewport({ width: element.clientWidth, height: element.clientHeight });
      const narrow = window.matchMedia('(max-width: 760px)').matches;
      if (compactRail.current !== narrow) {
        compactRail.current = narrow;
        setRailShown(layout === 'slides' || layout === 'pdf' && !narrow);
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    return () => observer.disconnect();
  }, [layout]);

  useEffect(() => {
    if (!navigation || !viewport.width || jump.current?.key === navigation.key) return;
    jump.current = navigation;
    if (slides) scrollRef.current?.scrollTo(0, 0);
    else {
      const target = pagesRef.current?.children[navigation.page - 1] as HTMLElement | undefined;
      if (target) scrollRef.current?.scrollTo({ top: target.offsetTop });
    }
  }, [navigation, slides, viewport.width]);

  useEffect(() => {
    const rail = railRef.current;
    const thumb = thumbsRef.current?.children[page - 1] as HTMLElement | undefined;
    if (!rail || !thumb) return;
    const outer = rail.getBoundingClientRect();
    const inner = thumb.getBoundingClientRect();
    if (inner.top < outer.top) rail.scrollTop += inner.top - outer.top;
    else if (inner.bottom > outer.bottom) rail.scrollTop += inner.bottom - outer.bottom;
    if (inner.left < outer.left) rail.scrollLeft += inner.left - outer.left;
    else if (inner.right > outer.right) rail.scrollLeft += inner.right - outer.right;
  }, [page, railShown]);

  function updateCurrentPage() {
    const root = scrollRef.current;
    const pages = pagesRef.current?.children;
    if (!root || !pages || !pages.length || slides) return;
    const line = root.scrollTop + Math.min(root.clientHeight / 4, 48);
    const next = root.scrollTop > 0 && root.scrollHeight - root.clientHeight - root.scrollTop < 2
      ? pages.length
      : getPdfPageAt(pages.length, line, index => (pages[index] as HTMLElement).offsetTop);
    if (next !== page) onPageChange(next);
  }

  return <div className={styles.pdfReadingPane} data-layout={layout}>
    <div className={styles.pdfReadingScroll} data-pdf-reading-scroll ref={scrollRef} onScroll={updateCurrentPage} tabIndex={0} role="region" aria-label={slides ? 'Просмотр слайда' : 'Страницы документа'}>
      <div className={styles.pdfReadingPages} ref={pagesRef}>
        {(slides ? [page] : numbers).map(number => <PdfReadingPage key={number} pdf={pdf} number={number} layout={layout}
          width={viewport.width} height={viewport.height} zoom={zoom} estimatedAspect={estimatedAspect}
          render={slides || number === page || nearPages.has(number)} />)}
      </div>
    </div>
    {pdf.numPages > 1 ? <>
      <button type="button" className={styles.pdfRailToggle} aria-expanded={railShown} onClick={() => setRailShown(value => !value)}>
        {slides ? 'Слайды' : 'Страницы'} <span>{page} / {pdf.numPages}</span>
      </button>
      {railShown ? <div className={styles.pdfReadingRail} ref={railRef} role="navigation" aria-label={slides ? 'Миниатюры слайдов' : 'Миниатюры страниц'}
        onKeyDown={event => {
          const previous = event.key === 'ArrowUp' || event.key === 'ArrowLeft';
          const next = event.key === 'ArrowDown' || event.key === 'ArrowRight';
          if (!previous && !next && event.key !== 'Home' && event.key !== 'End') return;
          event.preventDefault();
          event.stopPropagation();
          const target = event.key === 'Home' ? 1 : event.key === 'End' ? pdf.numPages : Math.max(1, Math.min(pdf.numPages, page + (previous ? -1 : 1)));
          (thumbsRef.current?.children[target - 1] as HTMLElement | undefined)?.focus({ preventScroll: true });
          onNavigate(target);
        }}>
        <div className={styles.pdfReadingThumbs} ref={thumbsRef}>
          {numbers.map(number => <PdfReadingThumb key={number} pdf={pdf} number={number} current={number === page} estimatedAspect={estimatedAspect}
            slides={slides} render={number === page || nearThumbs.has(number)} onSelect={() => onNavigate(number)} />)}
        </div>
      </div> : null}
    </> : null}
  </div>;
}
