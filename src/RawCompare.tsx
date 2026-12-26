import { useEffect, useMemo, useRef, useState } from 'react'
import type { Translate } from './i18n'
import type { Asset, Stock } from './types'
import type { RawPreview } from './platform.ts'
import { NEUTRAL_DEVELOP, RawRenderer, shrinkLinear } from './rawDevelop.ts'
import { tableFor, type LookFile } from './rawLooks.ts'
import type { Grade } from './rawCurve.ts'
import type { Detail } from './rawDetail.ts'
import { cropRect, type Edit } from './rawOutput.ts'
import { cutOut } from './rawCut.ts'

const PER_PAGE = 4
const TILE_EDGE = 900

export type CompareLook = { set: string; stock: Stock }

/** The photo under four looks at a time, each as it would be saved; pages run through the whole
 *  list and the original stays beside them. `before` shows the original in every tile. One WebGL
 *  context draws every tile in turn and each result is copied into its own canvas. */
export function RawCompare({ t, preview, looks, edit, plain, before, adapter, lookFile, grade, detail, halo, label, onPick }: {
  t: Translate; preview: RawPreview; looks: CompareLook[]; edit: Edit; plain: Float32Array | null; before: boolean
  adapter: Asset; lookFile: LookFile; grade: Grade; detail: Detail | null; halo: { data: Float32Array; width: number; height: number } | null
  label: (look: CompareLook) => string; onPick: (lookId: string | null) => void
}) {
  const { look: current, strength, develop, effects, level, ratio, offset, size, across } = edit
  const pages = Math.max(1, Math.ceil(looks.length / PER_PAGE))
  const [page, setPage] = useState(() => Math.max(0, Math.floor(looks.findIndex(l => l.stock.id === current) / PER_PAGE)))
  const at = Math.min(page, pages - 1)
  const shown = looks.slice(at * PER_PAGE, at * PER_PAGE + PER_PAGE)
  const ids = shown.map(l => l.stock.id).join(' ')
  const [done, setDone] = useState<Record<string, 'drawn' | 'failed'>>({})
  const tiles = useRef(new Map<string, HTMLCanvasElement>())
  const original = useRef<HTMLCanvasElement>(null)
  const drawer = useRef<{ canvas: HTMLCanvasElement; renderer: RawRenderer | null } | null>(null)
  const small = useMemo(() => shrinkLinear(preview.data, preview.width, preview.height, TILE_EDGE), [preview])

  /** `table` null draws the original. */
  function draw(tile: HTMLCanvasElement, table: Float32Array | null) {
    if (!drawer.current) { const canvas = document.createElement('canvas'); drawer.current = { canvas, renderer: RawRenderer.create(canvas) } }
    const { canvas, renderer } = drawer.current
    if (!renderer || !(table ?? plain)) throw new Error('webgl')
    const crop = cropRect(small.width, small.height, edit)
    renderer.setImage(small.data, small.width, small.height, preview.range)
    renderer.setCube((table ?? plain)!)
    renderer.setDetail(detail)
    renderer.setHalo(table ? halo : null)
    renderer.draw(table ? develop : NEUTRAL_DEVELOP, table ? effects : null, crop, level)
    cutOut(canvas, small.width, small.height, level, crop, tile)
  }

  const root = useRef<HTMLDivElement>(null)
  useEffect(() => () => { drawer.current?.renderer?.dispose(); drawer.current = null }, [])
  useEffect(() => { try { if (original.current && plain) draw(original.current, null) } catch { /* The tiles report it. */ } }, [small, plain, level, ratio, offset, size, across])
  useEffect(() => setDone({}), [ids])
  useEffect(() => {
    let live = true
    for (const { stock } of shown) {
      (before ? Promise.resolve(null) : tableFor({ look: stock.id, paper: null, strength }, adapter, preview.rendered, lookFile, grade)).then(table => {
        const tile = tiles.current.get(stock.id)
        if (!live || !tile) return
        draw(tile, table)
        setDone(d => ({ ...d, [stock.id]: 'drawn' }))
      }).catch(() => { if (live) setDone(d => ({ ...d, [stock.id]: 'failed' })) })
    }
    return () => { live = false }
  }, [ids, small, strength, develop, adapter.sha256, grade, detail, halo, effects, level, ratio, offset, size, across, before, plain])

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      // Not while the tab is hidden.
      if (!root.current?.offsetParent || (event.target as HTMLElement).closest('input,select,textarea')) return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        setPage(Math.min(pages - 1, Math.max(0, at + (event.key === 'ArrowRight' ? 1 : -1))))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [at, pages])

  return <div ref={root} className="raw-compare">
    <div className="raw-compare-grid">
      {shown.map(look => <button key={look.stock.id} type="button" className={look.stock.id === current ? 'active' : ''} onClick={() => onPick(look.stock.id)}>
        <canvas ref={el => { if (el) tiles.current.set(look.stock.id, el); else tiles.current.delete(look.stock.id) }} style={{ visibility: done[look.stock.id] === 'drawn' ? 'visible' : 'hidden' }}/>
        {done[look.stock.id] !== 'drawn' && <i>{done[look.stock.id] === 'failed' ? t('이 LUT는 불러오지 못했어요') : t('LUT를 불러오는 중…')}</i>}
        <span>{before ? t('원본') : label(look)}</span>
      </button>)}
      {!looks.length && <p>{t('맞는 LUT가 없어요')}</p>}
    </div>
    <div className="raw-compare-pager">
      <button type="button" className={`raw-original${current ? '' : ' active'}`} onClick={() => onPick(null)}><canvas ref={original}/><span>{t('원본')}</span></button>
      <div>
        <button type="button" disabled={at <= 0} onClick={() => setPage(at - 1)}>← {t('이전')}</button>
        <span>{at + 1} / {pages}</span>
        <button type="button" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>{t('다음')} →</button>
      </div>
    </div>
  </div>
}
