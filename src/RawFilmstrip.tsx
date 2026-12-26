import { useEffect, useRef, useState } from 'react'
import type { Translate } from './i18n'
import { rawThumbnail, type CourierPhoto } from './platform.ts'
import type { Edit } from './rawOutput.ts'

const isRawFile = (name: string) => /\.(rw2|dng)$/i.test(name)

/** Thumbnails being read; a few at a time, so a card is not asked for hundreds at once. */
let running = 0
const queue: (() => void)[] = []
function thumbnail(path: string, wanted: () => boolean): Promise<Blob | null> {
  return new Promise((resolve, reject) => {
    const next = () => { running--; queue.shift()?.() }
    const start = () => { running++; if (wanted()) rawThumbnail(path).then(resolve, reject).finally(next); else { resolve(null); next() } }
    if (running < 6) start(); else queue.push(start)
  })
}

export function Thumb({ photo }: { photo: CourierPhoto }) {
  const box = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const element = box.current
    if (!element) return
    let live = true, made = ''
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return
      observer.disconnect()
      thumbnail(photo.path, () => live).then(blob => { if (live && blob) setUrl(made = URL.createObjectURL(blob)) }, () => {})
    }, { rootMargin: '400px' })
    observer.observe(element)
    return () => { live = false; observer.disconnect(); if (made) URL.revokeObjectURL(made) }
  }, [photo])
  return <span ref={box} className="raw-thumb">{url ? <img src={url} alt="" draggable={false}/> : <i>{isRawFile(photo.name) ? 'RAW' : photo.name.split('.').pop()!.toUpperCase()}</i>}</span>
}

export function RawFilmstrip({ t, photos, edits, active, selected, onSelect }: {
  t: Translate; photos: CourierPhoto[]; edits: Record<string, Edit>; active: string | null; selected: ReadonlySet<string>
  onSelect: (path: string, keys: { toggle: boolean; range: boolean }) => void
}) {
  const strip = useRef<HTMLUListElement>(null)
  useEffect(() => { strip.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [active])
  // A mouse wheel turns the strip sideways; a trackpad's own sideways movement is left alone.
  useEffect(() => {
    const element = strip.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX) || element.scrollWidth <= element.clientWidth) return
      event.preventDefault()
      element.scrollLeft += event.deltaMode === 1 ? event.deltaY * 32 : event.deltaY
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [])
  return <ul ref={strip} className="raw-strip" aria-label={t('필름스트립')}>
    {photos.map(photo => { const edit = edits[photo.path]; return <li key={photo.path}>
      <button type="button" data-photo={photo.path} title={photo.name} aria-current={photo.path === active} aria-pressed={selected.has(photo.path)} className={edit?.flag === -1 ? 'rejected' : ''}
        onClick={e => onSelect(photo.path, { toggle: e.metaKey || e.ctrlKey, range: e.shiftKey })}>
        <Thumb photo={photo}/>
        <span className="raw-marks">{edit?.flag === 1 && <b aria-label={t('채택')}>⚑</b>}{edit?.flag === -1 && <b aria-label={t('제외')}>✕</b>}{edit?.rating ? <em>{'★'.repeat(edit.rating)}</em> : null}{edit?.look && <u>LUT</u>}</span>
      </button>
    </li> })}
  </ul>
}
