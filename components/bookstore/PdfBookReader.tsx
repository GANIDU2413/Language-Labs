'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'

pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs'

interface PdfBookReaderProps {
  bookId: string
  title: string
  onClose: () => void
}

export default function PdfBookReader({
  bookId,
  title,
  onClose,
}: PdfBookReaderProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewportAreaRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const renderTaskRef = useRef<RenderTask | null>(null)

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null)
  const [numPages, setNumPages] = useState(0)
  const [currentPage, setCurrentPage] = useState(1)
  const [pageInput, setPageInput] = useState('1')
  const [zoomMode, setZoomMode] = useState<'fit' | 'custom'>('fit')
  const [zoomScale, setZoomScale] = useState(1)
  const [containerWidth, setContainerWidth] = useState(0)
  const [docLoading, setDocLoading] = useState(true)
  const [pageRendering, setPageRendering] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [reloadNonce, setReloadNonce] = useState(0)

  // Measure available width for responsive Fit-to-Width rendering
  useEffect(() => {
    const el = viewportAreaRef.current
    if (!el) return
    const updateWidth = () => {
      setContainerWidth(el.clientWidth)
    }
    updateWidth()
    const observer = new ResizeObserver(updateWidth)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Lock background page scroll while reader is open
  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [])

  // Track native Fullscreen state
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener('fullscreenchange', handleFsChange)
    return () => document.removeEventListener('fullscreenchange', handleFsChange)
  }, [])

  // Load PDF document lazily using HTTP Range chunks
  useEffect(() => {
    let cancelled = false
    const loadingTask = pdfjsLib.getDocument({
      url: `/api/bookstore/${bookId}/pdf`,
      disableRange: false,
      disableStream: true,
      disableAutoFetch: true,
      rangeChunkSize: 262144,
    })

    loadingTask.promise
      .then((doc) => {
        if (cancelled) {
          void doc.cleanup()
          return
        }
        setPdfDoc(doc)
        setNumPages(doc.numPages)
        setCurrentPage(1)
        setPageInput('1')
        setErrorMessage('')
        setDocLoading(false)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Could not load this PDF. Please check your connection and try again.'
        setErrorMessage(msg)
        setDocLoading(false)
      })

    return () => {
      cancelled = true
      void loadingTask.destroy()
    }
  }, [bookId, reloadNonce])

  // Clean up PDFDocumentProxy on unmount/change
  useEffect(() => {
    return () => {
      if (pdfDoc) {
        void pdfDoc.cleanup()
      }
    }
  }, [pdfDoc])

  // Render only the active page onto the canvas (lazy page rendering)
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return
    let cancelled = false

    async function renderCurrentPage() {
      if (!pdfDoc || !canvasRef.current) return

      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel()
        } catch {
          // Ignore cancellation error
        }
        renderTaskRef.current = null
      }

      setPageRendering(true)
      try {
        const page = await pdfDoc.getPage(currentPage)
        if (cancelled || !canvasRef.current) return

        const baseViewport = page.getViewport({ scale: 1 })
        const availableW = Math.max(260, (containerWidth || window.innerWidth) - 32)
        const fitScale = Math.min(2.2, availableW / baseViewport.width)
        const effectiveScale =
          zoomMode === 'fit' ? fitScale : Math.min(2.5, Math.max(0.5, zoomScale))

        const viewport = page.getViewport({ scale: effectiveScale })
        const dpr = Math.min(window.devicePixelRatio || 1, 2)

        const canvas = canvasRef.current
        canvas.width = Math.floor(viewport.width * dpr)
        canvas.height = Math.floor(viewport.height * dpr)
        canvas.style.width = `${Math.floor(viewport.width)}px`
        canvas.style.height = `${Math.floor(viewport.height)}px`

        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        }

        const task = page.render({
          canvas,
          viewport,
        })
        renderTaskRef.current = task
        await task.promise
      } catch (err: unknown) {
        if (
          err instanceof Error &&
          err.name === 'RenderingCancelledException'
        ) {
          return
        }
        if (!cancelled) {
          setErrorMessage('Failed to render this page. Please try again.')
        }
      } finally {
        if (!cancelled) {
          setPageRendering(false)
        }
      }
    }

    void renderCurrentPage()

    return () => {
      cancelled = true
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel()
        } catch {
          // Ignore
        }
      }
    }
  }, [pdfDoc, currentPage, zoomMode, zoomScale, containerWidth])

  const goToPage = useCallback(
    (next: number) => {
      if (!numPages) return
      const clamped = Math.max(1, Math.min(numPages, next))
      setCurrentPage(clamped)
      setPageInput(String(clamped))
      viewportAreaRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    },
    [numPages]
  )

  // Keyboard shortcuts: Left/Right page nav, Escape to exit
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) {
        onClose()
      } else if (e.key === 'ArrowLeft') {
        goToPage(currentPage - 1)
      } else if (e.key === 'ArrowRight') {
        goToPage(currentPage + 1)
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [currentPage, goToPage, onClose])

  async function toggleFullscreen() {
    const el = containerRef.current
    if (!el) return
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen()
      } else if (el.requestFullscreen) {
        await el.requestFullscreen()
      }
    } catch {
      // Some mobile browsers (e.g. iOS Safari) disallow Fullscreen API on divs;
      // the reader is already full-viewport on mobile.
    }
  }

  function handleZoomOut() {
    setZoomMode('custom')
    setZoomScale((prev) => Math.max(0.6, Number((prev - 0.2).toFixed(2))))
  }

  function handleZoomIn() {
    setZoomMode('custom')
    setZoomScale((prev) => Math.min(2.5, Number((prev + 0.2).toFixed(2))))
  }

  function handleFitWidth() {
    setZoomMode('fit')
    setZoomScale(1)
  }

  function handlePageSubmit(e: React.FormEvent) {
    e.preventDefault()
    const parsed = Number.parseInt(pageInput, 10)
    if (Number.isFinite(parsed)) {
      goToPage(parsed)
    } else {
      setPageInput(String(currentPage))
    }
  }

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Reading ${title}`}
      className="fixed inset-0 z-50 flex flex-col bg-deep-blue text-lab-white"
    >
      {/* Top Reader Toolbar */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-deep-blue px-3 py-2.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 items-center gap-1.5 rounded-lab border border-white/20 bg-white/10 px-3 text-xs font-semibold text-white transition-colors hover:bg-white/20 sm:text-sm"
          >
            ← Close
          </button>
          <h2 className="truncate text-sm font-bold text-white sm:text-base">
            {title}
          </h2>
        </div>

        {/* Zoom & Fullscreen Controls (no download button) */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={handleZoomOut}
            aria-label="Zoom out"
            className="flex h-9 w-9 items-center justify-center rounded-lab border border-white/20 bg-white/10 text-base font-bold text-white transition-colors hover:bg-white/20"
          >
            −
          </button>
          <button
            type="button"
            onClick={handleFitWidth}
            className={`h-9 rounded-lab border px-2.5 text-xs font-semibold transition-colors ${
              zoomMode === 'fit'
                ? 'border-electric-blue bg-electric-blue text-white'
                : 'border-white/20 bg-white/10 text-white hover:bg-white/20'
            }`}
          >
            {zoomMode === 'fit' ? 'Fit' : `${Math.round(zoomScale * 100)}%`}
          </button>
          <button
            type="button"
            onClick={handleZoomIn}
            aria-label="Zoom in"
            className="flex h-9 w-9 items-center justify-center rounded-lab border border-white/20 bg-white/10 text-base font-bold text-white transition-colors hover:bg-white/20"
          >
            +
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
            className="hidden h-9 items-center gap-1 rounded-lab border border-white/20 bg-white/10 px-3 text-xs font-semibold text-white transition-colors hover:bg-white/20 sm:inline-flex"
          >
            {isFullscreen ? 'Exit Fullscreen' : '⛶ Fullscreen'}
          </button>
        </div>
      </header>

      {/* Main Canvas Area */}
      <div
        ref={viewportAreaRef}
        onContextMenu={(e) => e.preventDefault()}
        className="relative flex-1 overflow-auto bg-[#07101E] p-3 sm:p-6"
      >
        {docLoading ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <span className="h-10 w-10 animate-spin rounded-full border-4 border-electric-blue border-t-transparent" />
            <p className="text-sm font-medium text-blue-light">
              Opening book...
            </p>
          </div>
        ) : errorMessage ? (
          <div className="mx-auto flex h-full max-w-md flex-col items-center justify-center gap-4 text-center">
            <span className="text-4xl">📕</span>
            <p className="text-base font-semibold text-white">
              Unable to load book
            </p>
            <p className="text-sm text-gray-300">{errorMessage}</p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => {
                  setDocLoading(true)
                  setErrorMessage('')
                  setPdfDoc(null)
                  setNumPages(0)
                  setReloadNonce((n) => n + 1)
                }}
                className="rounded-lab bg-electric-blue px-5 py-2.5 text-sm font-semibold text-white hover:bg-electric-blue/90"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lab border border-white/25 px-5 py-2.5 text-sm font-semibold text-white hover:bg-white/10"
              >
                Back
              </button>
            </div>
          </div>
        ) : (
          <div className="flex min-h-full items-start justify-center">
            <div className="relative rounded-md bg-white shadow-2xl">
              <canvas ref={canvasRef} className="block rounded-md select-none" />
              {pageRendering && (
                <div className="absolute inset-0 flex items-center justify-center rounded-md bg-deep-blue/25 backdrop-blur-[1px]">
                  <span className="h-8 w-8 animate-spin rounded-full border-3 border-electric-blue border-t-transparent" />
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Page Navigation Bar */}
      {!docLoading && !errorMessage && numPages > 0 && (
        <footer className="flex items-center justify-between gap-2 border-t border-white/10 bg-deep-blue px-3 py-2.5 sm:justify-center sm:gap-5 sm:px-5">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => goToPage(currentPage - 1)}
            className="inline-flex min-h-9 items-center rounded-lab border border-white/20 bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            ← Prev
          </button>

          <form
            onSubmit={handlePageSubmit}
            className="flex items-center gap-2 text-xs font-medium text-blue-light sm:text-sm"
          >
            <span>Page</span>
            <input
              type="number"
              min={1}
              max={numPages}
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              aria-label="Page number"
              className="w-14 rounded border border-white/25 bg-white/10 px-2 py-1 text-center text-white outline-none focus:border-electric-blue"
            />
            <span>of {numPages}</span>
          </form>

          <button
            type="button"
            disabled={currentPage >= numPages}
            onClick={() => goToPage(currentPage + 1)}
            className="inline-flex min-h-9 items-center rounded-lab border border-white/20 bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            Next →
          </button>
        </footer>
      )}
    </div>
  )
}
