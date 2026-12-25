import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Catalog, Sample } from '../types'
import { fetchVerifiedAsset } from '../assets'
import { parseStdCube, applyStdLut, type Cube } from '../lut'
import { serializeCube } from '../printTiming'
import { PHOTO_ACCEPT, usePhotoLook, usePhotoUpload, useSamplePhoto, type LookSource } from '../usePhoto'
import { useHoverIntent } from '../useHoverIntent'
import { sampleText, type Locale, type Translate } from '../i18n'
import { isMobileApp, reportDownload, saveFile, serverUrl } from '../platform.ts'
import type { PutInfo } from '../PutGuide'
import { CameraRegister } from '../CameraRegister'
import { bakeRecipeCube, describeSettings, NEUTRAL_SETTINGS, RECIPE_MODEL, type Chrome, type DynamicRange, type RecipeSettings } from './model.ts'
import { EXAMPLE_RECIPES, type ExampleRecipe } from './presets.ts'
import { fieldsFromText, parseRecipeFields, type ParsedRecipe, type RecipeField } from './parse.ts'
import { exportRecipes, importRecipes, loadRecipes, newId, saveRecipes, type RecipeSource, type SavedRecipe } from './store.ts'

import './recipeStudio.css'

const FUJISTYLE_RECIPES = 'https://www.fujistyleapp.com/fujifilm-recipes/'

type Draft = { id?: string; example?: string; start?: string; name: string; settings: RecipeSettings; exposure?: string; note?: string; source?: RecipeSource; notInLut?: RecipeField[] }

const simNames: Record<string, string> = {
  fuji_sim_provia: 'PROVIA', fuji_sim_velvia: 'Velvia', fuji_sim_astia: 'ASTIA', fuji_sim_classic_chrome: 'CLASSIC CHROME', fuji_sim_reala_ace: 'REALA ACE',
  fuji_sim_pro_neg: 'PRO Neg.', fuji_sim_classic_neg: 'CLASSIC Neg.', fuji_sim_eterna: 'ETERNA', fuji_sim_eterna_bleach_bypass: 'ETERNA BLEACH BYPASS',
}
const fromExample = (e: ExampleRecipe): Draft => ({ example: e.id, name: e.name, settings: { ...e.settings }, exposure: e.exposure, source: { site: e.inspiredBy, ...(e.url ? { url: e.url } : {}), ...(e.author ? { author: e.author } : {}) } })
const fromSim = (base: string, name: string): Draft => ({ start: base, name, settings: { base, ...NEUTRAL_SETTINGS } })
const fromSaved = (r: SavedRecipe): Draft => ({ id: r.id, name: r.name, settings: { ...r.settings }, exposure: r.exposure, note: r.note, source: r.source, notInLut: r.notInLut })
const signed = (v: number) => (v > 0 ? '+' : '') + v
const slug = (text: string) => text.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toUpperCase().slice(0, 40)
const cubeFilename = (name: string, base: string) => `RECIPE-${slug(name) || slug(simNames[base] || 'CUSTOM')}-STD.cube`

/** Supplied simulation cubes, fetched once and verified against the catalog. */
function useSimCubes(catalog: Catalog) {
  const cache = useRef(new Map<string, Promise<Cube>>())
  return useCallback((base: string) => {
    let hit = cache.current.get(base)
    if (!hit) {
      const look = catalog.suppliedFuji?.looks.find(l => l.stock.id === base)
      hit = look ? fetchVerifiedAsset(look.std).then(buffer => parseStdCube(new TextDecoder().decode(buffer))) : Promise.reject(new Error('unknown simulation'))
      hit.catch(() => cache.current.delete(base))
      cache.current.set(base, hit)
    }
    return hit
  }, [catalog])
}

type ThumbItem = { id: string; settings: RecipeSettings }
/** Small previews (examples and plain simulations) on one sample thumbnail, baked one after another. */
function useRecipeThumbs(sample: Sample | undefined, loadSim: (base: string) => Promise<Cube>, items: ThumbItem[]) {
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!sample) return
    let active = true
    void (async () => {
      try {
        const blob = await (await fetch(serverUrl(sample.thumbnailPath || sample.path))).blob()
        const bitmap = await createImageBitmap(blob)
        const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height
        const context = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })!
        context.drawImage(bitmap, 0, 0); bitmap.close()
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
        for (const item of items) {
          if (!active) return
          const cube = bakeRecipeCube(await loadSim(item.settings.base), item.settings)
          context.putImageData(new ImageData(applyStdLut(pixels, cube) as Uint8ClampedArray<ArrayBuffer>, canvas.width, canvas.height), 0, 0)
          const url = canvas.toDataURL('image/jpeg', 0.85)
          if (active) setThumbs(prev => ({ ...prev, [item.id]: url }))
          await new Promise(resolve => setTimeout(resolve, 0))
        }
      } catch { /* Cards show without a preview. */ }
    })()
    return () => { active = false }
  }, [sample, loadSim, items])
  return thumbs
}

/** Sample thumbnails in one row. Arrows, the wheel or a mouse drag slide the row; a click
 *  (without dragging) picks a photo. Touch screens keep native swiping. */
function SampleStrip({ t, children }: { t: Translate; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null)
  const [ends, setEnds] = useState({ start: true, end: true })
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null)
  const measure = useCallback(() => {
    const el = row.current; if (!el) return
    setEnds({ start: el.scrollLeft <= 2, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 2 })
  }, [])
  useEffect(() => {
    const el = row.current; if (!el) return
    measure()
    const observer = new ResizeObserver(measure); observer.observe(el)
    // Vertical wheel slides the row instead of the page while the pointer is over it.
    const wheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return
      const atStart = el.scrollLeft <= 0 && e.deltaY < 0, atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 && e.deltaY > 0
      if (atStart || atEnd) return
      e.preventDefault(); el.scrollLeft += e.deltaY
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => { observer.disconnect(); el.removeEventListener('wheel', wheel) }
  }, [measure])
  const page = (dir: number) => { const el = row.current; if (el) el.scrollBy({ left: dir * Math.max(el.clientWidth - 80, 80), behavior: 'smooth' }) }
  return <div className="rcp-strip">
    <button type="button" className="rcp-strip-arrow prev" aria-label={t("이전 사진들")} disabled={ends.start} onClick={() => page(-1)}>‹</button>
    <div ref={row} className="rcp-samples" onScroll={measure}
      onPointerDown={e => { if (e.pointerType !== 'mouse' || e.button !== 0) return; drag.current = { x: e.clientX, left: row.current!.scrollLeft, moved: false } }}
      onPointerMove={e => { const d = drag.current; if (!d) return; const dx = e.clientX - d.x; if (Math.abs(dx) > 5) { if (!d.moved) row.current!.setPointerCapture(e.pointerId); d.moved = true; row.current!.scrollLeft = d.left - dx; row.current!.classList.add('dragging') } }}
      onPointerUp={() => { setTimeout(() => { drag.current = null }, 0); row.current?.classList.remove('dragging') }}
      onClickCapture={e => { if (drag.current?.moved) { e.preventDefault(); e.stopPropagation() } drag.current = null }}
      onDragStart={e => e.preventDefault()}>{children}</div>
    <button type="button" className="rcp-strip-arrow next" aria-label={t("다음 사진들")} disabled={ends.end} onClick={() => page(1)}>›</button>
  </div>
}

function Gauge({ label, value, min, max, step, onChange, format = signed }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format?: (v: number) => string }) {
  return <label className="rcp-gauge"><span>{label}</span><input type="range" min={min} max={max} step={step} value={value} aria-label={label} onChange={e => onChange(Number(e.target.value))}/>
    <input type="number" className="rcp-number" min={min} max={max} step={step} value={value} aria-label={label} onChange={e => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(v) }}/><output>{format(value)}</output></label>
}

function Segments<T extends number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return <div className="rcp-segment-row"><span>{label}</span><div className="rcp-segments" role="radiogroup" aria-label={label}>{options.map(([v, text]) =>
    <button type="button" key={v} role="radio" aria-checked={value === v} className={value === v ? 'active' : ''} onClick={() => onChange(v)}>{text}</button>)}</div></div>
}

/** The picture with the recipe on it. The last one stays until the next is ready, so the
 *  original does not flash through between two looks. */
function ResultPicture({ path, alt }: { path?: string; alt: string }) {
  const [shown, setShown] = useState<string>()
  const layers = [...new Set([shown, path])].filter((x): x is string => !!x)
  return <>{layers.map(layer => <img key={layer} src={layer} alt={layer === layers.at(-1) ? alt : ''} onLoad={() => setShown(layer)}/>)}</>
}

export function RecipeStudio({ catalog, locale, t, onPut }: { catalog: Catalog; locale: Locale; t: Translate; onPut: (info: PutInfo) => void }) {
  const samples = catalog.samples
  const loadSim = useSimCubes(catalog)
  const [recipes, setRecipes] = useState<SavedRecipe[]>(() => loadRecipes())
  const [tab, setTab] = useState<'examples' | 'sims'>('examples')
  const [mineOpen, setMineOpen] = useState(false)
  const [draft, setDraft] = useState<Draft>(() => fromExample(EXAMPLE_RECIPES[0]))
  const [dirty, setDirty] = useState(false)
  const [sampleId, setSampleId] = useState(samples[0]?.id)
  const [useUpload, setUseUpload] = useState(false)
  const [showOriginal, setShowOriginal] = useState(false)
  const [look, setLook] = useState<LookSource>()
  const [notice, setNotice] = useState('')
  const [importOpen, setImportOpen] = useState(false)
  const upload = usePhotoUpload(() => setUseUpload(true))
  const sample = samples.find(s => s.id === sampleId) || samples[0]
  const samplePhoto = useSamplePhoto(useUpload && upload.photo ? null : sample)
  const photo = useUpload && upload.photo ? upload.photo : samplePhoto.photo
  const result = usePhotoLook(photo, look)
  // Camera menu order (PROVIA, Velvia, ASTIA …); unknown ids last.
  const order = Object.keys(simNames)
  const sims = (catalog.suppliedFuji?.looks.map(l => l.stock.id) ?? []).sort((x, y) => (order.indexOf(x) + 1 || 99) - (order.indexOf(y) + 1 || 99))
  const thumbItems = useMemo<ThumbItem[]>(() => [...EXAMPLE_RECIPES.map(e => ({ id: e.id, settings: e.settings })), ...sims.map(base => ({ id: 'sim:' + base, settings: { base, ...NEUTRAL_SETTINGS } }))], [catalog]) // eslint-disable-line react-hooks/exhaustive-deps
  const thumbs = useRecipeThumbs(samples[0], loadSim, thumbItems)
  const backupInput = useRef<HTMLInputElement>(null)
  const s = draft.settings
  // Resting the mouse on a card shows its colours only; the recipe being edited stays as it is.
  const hoverIntent = useHoverIntent()
  const [hover, setHover] = useState<{ name: string; settings: RecipeSettings }>()
  const endHover = () => { hoverIntent.stop(); setHover(undefined) }
  const seen = hover?.settings ?? s
  const settingsKey = JSON.stringify(seen)

  // Bake on every change (about 20 ms); a short delay keeps slider drags smooth, choices need none.
  useEffect(() => {
    let active = true
    const timer = setTimeout(() => { loadSim(seen.base).then(sim => { if (active) setLook({ key: settingsKey, cube: bakeRecipeCube(sim, seen) }) }, () => { if (active) setNotice(t("필름 시뮬레이션을 불러오지 못했어요. 새로고침해 주세요.")) }) }, dirty && !hover ? 40 : 0)
    return () => { active = false; clearTimeout(timer) }
  }, [settingsKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const update = (patch: Partial<RecipeSettings>) => { setDraft(d => ({ ...d, settings: { ...d.settings, ...patch } })); setDirty(true); setNotice('') }
  const edit = (patch: Partial<Draft>) => { setDraft(d => ({ ...d, ...patch })); setDirty(true); setNotice('') }
  const confirmLeave = () => !dirty || window.confirm(t("저장하지 않고 나갈까요?"))
  const open = (next: Draft) => { if (!confirmLeave()) return; setDraft(next); setDirty(false); setNotice('') }
  const persist = (list: SavedRecipe[]) => { setRecipes(list); if (!saveRecipes(list)) setNotice(t("저장하지 못했어요. 백업 파일로 저장해 주세요.")) }

  function save(asCopy = false) {
    const now = new Date().toISOString()
    const existing = !asCopy && draft.id ? recipes.find(r => r.id === draft.id) : undefined
    const name = (draft.name.trim() || t("내 레시피")).slice(0, 80)
    const recipe: SavedRecipe = { id: existing?.id || newId(), name: asCopy ? `${name} ${t("사본")}`.slice(0, 80) : name, settings: { ...s },
      exposure: draft.exposure, note: draft.note, source: draft.source, notInLut: draft.notInLut, createdAt: existing?.createdAt || now, updatedAt: now, model: RECIPE_MODEL }
    persist(existing ? recipes.map(r => r.id === recipe.id ? recipe : r) : [recipe, ...recipes])
    setDraft(fromSaved(recipe)); setDirty(false); setNotice(t("‘{0}’을 이 브라우저에 저장했어요.", [recipe.name]))
  }
  function remove() {
    if (!draft.id || !window.confirm(t("‘{0}’을 지울까요? 되돌릴 수 없어요.", [draft.name]))) return
    const list = recipes.filter(r => r.id !== draft.id)
    persist(list); setDraft(fromExample(EXAMPLE_RECIPES[0])); setDirty(false); setNotice(t("‘{0}’을 지웠어요.", [draft.name]))
  }

  const filename = cubeFilename(draft.name, s.base)
  async function cubeText() {
    const sim = await loadSim(s.base)
    return serializeCube(bakeRecipeCube(sim, s), 'STD', `${draft.name} (Fuji recipe approx)`, `${describeSettings(s)} | Grain, clarity, sharpness and NR not included${draft.source?.url ? ' | Source ' + draft.source.url : ''}`)
  }
  const [savedFile, setSavedFile] = useState('')
  const fileKey = `${filename}|${JSON.stringify(s)}`
  async function download() {
    try { if (await saveFile(filename, await cubeText(), 'application/octet-stream')) { reportDownload(filename, 'made'); setSavedFile(fileKey); setNotice(t("{0} · 브라우저에서 만든 파일을 받았어요.", [filename])); return true } }
    catch (e) { setNotice(e instanceof Error ? e.message : t("파일을 받지 못했어요. 다시 눌러 주세요.")) }
    return false
  }
  async function exportBackup() {
    const name = `sosang-recipes-${new Date().toISOString().slice(0, 10)}.json`
    if (await saveFile(name, exportRecipes(recipes), 'application/json')) setNotice(t("레시피 {0}개를 {1}로 저장했어요.", [recipes.length, name]))
  }
  async function importBackup(file: File) {
    try { const added = importRecipes(await file.text(), recipes); persist([...added, ...recipes]); setMineOpen(true); setNotice(t("레시피 {0}개를 불러왔어요.", [added.length])) }
    catch { setNotice(t("sosang 레시피 백업 파일을 골라 주세요.")) }
  }
  function adopt(parsed: ParsedRecipe, meta: { name?: string; source?: RecipeSource }) {
    if (!parsed.settings || !confirmLeave()) return
    setDraft({ name: meta.name || t("가져온 레시피"), settings: parsed.settings, exposure: parsed.exposure, source: meta.source, notInLut: parsed.notInLut })
    setDirty(true); setImportOpen(false); setNotice(t("레시피를 가져왔어요. 확인하고 저장해 주세요."))
  }

  const list = tab === 'examples'
    ? EXAMPLE_RECIPES.map(e => ({ key: e.id, name: e.name, sub: `${simNames[e.settings.base]}`, thumb: thumbs[e.id], active: draft.example === e.id, settings: e.settings, open: () => open(fromExample(e)) }))
    : sims.map(base => ({ key: base, name: simNames[base] || base, sub: t("레시피 없이 시작"), thumb: thumbs['sim:' + base], active: draft.start === base, settings: { base, ...NEUTRAL_SETTINGS } as RecipeSettings, open: () => open(fromSim(base, `${simNames[base] || base} ${t("레시피")}`)) }))

  return <div className="rcp">
    <div className="rcp-intro"><div><h1>{t("후지 레시피")}</h1><p>{t("후지 레시피를 루믹스에서 쓸 수 있는 LUT로 만들어요.")}</p></div>
      <div className="rcp-top-actions">
        <a className="rcp-fujistyle-link" href={FUJISTYLE_RECIPES} target="_blank" rel="noreferrer">{t("FUJISTYLE에서 레시피 찾기")}<span aria-hidden="true">↗</span></a>
        <button type="button" className="rcp-mine-button" aria-haspopup="dialog" onClick={() => setMineOpen(true)}>{t("내 레시피")} <small>{recipes.length}</small></button>
        <button type="button" className="primary" onClick={() => setImportOpen(true)}>{t("레시피 가져오기")}</button>
        <input ref={backupInput} type="file" accept="application/json,.json" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importBackup(f) }}/>
      </div></div>
    <div className="rcp-grid">
      <aside className="rcp-list">
        <div className="rcp-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'examples'} className={tab === 'examples' ? 'active' : ''} onClick={() => setTab('examples')}>{t("추천 레시피")} <small>{EXAMPLE_RECIPES.length}</small></button>
          <button role="tab" aria-selected={tab === 'sims'} className={tab === 'sims' ? 'active' : ''} onClick={() => setTab('sims')}>{t("직접 만들기")} <small>{sims.length}</small></button>
        </div>
        <div className="rcp-cards examples" onPointerLeave={endHover}>{list.map(item => <button type="button" key={item.key} className={`rcp-card ${item.active ? 'active' : ''}`} aria-pressed={item.active} onClick={() => { endHover(); item.open() }}
            onPointerMove={e => hoverIntent.over(e, item.key, () => setHover(item.active && !dirty ? undefined : { name: item.name, settings: item.settings }))} onPointerLeave={hoverIntent.stop}>
            <span className="rcp-thumb">{item.thumb ? <img src={item.thumb} alt=""/> : <i/>}</span>
            <span className="rcp-card-text"><strong>{item.name}</strong><small>{item.sub}</small></span></button>)}</div>
        <p className="rcp-list-note">{tab === 'examples' ? t("마음에 드는 레시피를 골라 내 취향대로 바꿔 보세요.") : t("필름 시뮬레이션에서 시작해 나만의 레시피를 만들어요.")}</p>
      </aside>

      <section className="rcp-preview" aria-label={t("미리보기")}>
        <div className="rcp-stage">
          {photo ? <div className="rcp-compare" style={{ aspectRatio: `${photo.sample.width} / ${photo.sample.height}`, '--rcp-ar': photo.sample.width / photo.sample.height } as CSSProperties}>
            <img src={photo.sample.path.startsWith('blob:') ? photo.sample.path : serverUrl(photo.sample.path)} alt={t("원본")}/>
            {!showOriginal && <ResultPicture key={photo.sample.id} path={result.path} alt={hover?.name ?? draft.name}/>}
            <div className="rcp-view segmented" role="group" aria-label={t("보기")}>
              <button type="button" aria-pressed={showOriginal} className={showOriginal ? 'active' : ''} onClick={() => setShowOriginal(true)}>{t("원본")}</button>
              <button type="button" aria-pressed={!showOriginal} className={!showOriginal ? 'active' : ''} onClick={() => setShowOriginal(false)}>{t("적용")}</button>
            </div>
            <span className="rcp-tag right">{showOriginal ? t("원본") : hover?.name ?? draft.name}</span>
          </div> : <div className="rcp-loading">{samplePhoto.error || t("사진을 불러오는 중…")}</div>}
          {result.error && <p className="rcp-error">{result.error}</p>}
        </div>
        <SampleStrip t={t}>{samples.map(x => <button type="button" key={x.id} className={!useUpload && x.id === sample?.id ? 'active' : ''} aria-pressed={!useUpload && x.id === sample?.id} title={sampleText(x, 'name', locale)} onClick={() => { setSampleId(x.id); setUseUpload(false) }}><img src={serverUrl(x.thumbnailPath || x.path)} alt={sampleText(x, 'name', locale)} loading="lazy"/></button>)}
          <label className={`rcp-upload ${useUpload && upload.photo ? 'active' : ''}`}>{upload.loading ? '…' : t("내 사진")}<input type="file" accept={PHOTO_ACCEPT} hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload.upload(f) }}/></label></SampleStrip>
        {upload.error && <p className="rcp-error">{upload.error}</p>}
        {sample && !useUpload && <p className="rcp-credit">{sampleText(sample, 'credit', locale)}{sample.source && <> · <a href={sample.source} target="_blank" rel="noreferrer">{t("출처")}</a></>}</p>}
      </section>

      <aside className="rcp-editor">
        <div className="rcp-box">
          <input className="rcp-name" value={draft.name} maxLength={80} aria-label={t("레시피 이름")} onChange={e => edit({ name: e.target.value })}/>
          {draft.source && <p className="rcp-source">{t("출처")}: {draft.source.url ? <a href={draft.source.url} target="_blank" rel="noreferrer noopener">{draft.source.name || draft.source.site}</a> : draft.source.site}{draft.source.author ? ` · ${draft.source.author}` : ''}</p>}
          <label className="rcp-field"><span>{t("필름 시뮬레이션")}</span><select value={s.base} onChange={e => update({ base: e.target.value })}>{catalog.suppliedFuji?.looks.map(l => <option key={l.stock.id} value={l.stock.id}>{simNames[l.stock.id] || l.stock.name}</option>)}</select></label>
          <Segments label="DR" value={s.dr} options={[[100, '100'], [200, '200'], [400, '400']] as [DynamicRange, string][]} onChange={dr => update({ dr })}/>
          <Gauge label={t("하이라이트")} value={s.highlight} min={-2} max={4} step={0.5} onChange={highlight => update({ highlight })}/>
          <Gauge label={t("섀도우")} value={s.shadow} min={-2} max={4} step={0.5} onChange={shadow => update({ shadow })}/>
          <Gauge label={t("컬러")} value={s.color} min={-4} max={4} step={1} onChange={color => update({ color })}/>
          <Segments label={t("컬러 크롬")} value={s.chrome} options={[[0, t("끔")], [1, t("약")], [2, t("강")]] as [Chrome, string][]} onChange={chrome => update({ chrome })}/>
          <Segments label={t("크롬 FX 블루")} value={s.fxBlue ?? 0} options={[[0, t("끔")], [1, t("약")], [2, t("강")]] as [Chrome, string][]} onChange={fxBlue => { update({ fxBlue }); setDraft(d => ({ ...d, notInLut: d.notInLut?.filter(f => !/fx\s*blue|chrome.*blue/i.test(f.label)) })) }}/>
          <div className="rcp-wb"><label className="rcp-check"><input type="checkbox" checked={s.kelvin !== null} onChange={e => update({ kelvin: e.target.checked ? 5500 : null })}/>{t("색온도 고정")}</label>
            {s.kelvin !== null ? <Gauge label="K" value={s.kelvin} min={2500} max={10000} step={100} format={v => `${v}K`} onChange={kelvin => update({ kelvin })}/> : <small>{t("오토 WB (찍은 장면의 WB 그대로)")}</small>}</div>
          <Gauge label={t("WB 빨강")} value={s.wbR} min={-9} max={9} step={1} onChange={wbR => update({ wbR })}/>
          <Gauge label={t("WB 파랑")} value={s.wbB} min={-9} max={9} step={1} onChange={wbB => update({ wbB })}/>
          <label className="rcp-field"><span>{t("노출 보정 메모")}</span><input value={draft.exposure || ''} maxLength={40} placeholder="+1/3 ~ +2/3" onChange={e => edit({ exposure: e.target.value })}/></label>
          <label className="rcp-field"><span>{t("메모")}</span><textarea rows={2} maxLength={1000} value={draft.note || ''} onChange={e => edit({ note: e.target.value })}/></label>
          {!!draft.notInLut?.length && <div className="rcp-notinlut"><span>{t("LUT에서 제외되는 설정")}</span><p>{draft.notInLut.map(f => `${f.label} ${f.value}`).join(' · ')}</p></div>}
          <div className="rcp-save-row">
            <button type="button" className="primary" onClick={() => save()}>{draft.id ? (dirty ? t("저장") : t("저장됨")) : t("내 레시피로 저장")}</button>
            {draft.id && <button type="button" onClick={() => save(true)}>{t("복제")}</button>}
            {draft.id && <button type="button" className="danger" onClick={remove}>{t("삭제")}</button>}
          </div>
        </div>
        <div className="rcp-box">
          <button type="button" className="download-button" onClick={() => void download()}><span>{t("LUT 받기")}</span></button>
          {!isMobileApp() && <button type="button" className="put-button" onClick={() => onPut({ title: draft.name.trim() || t("내 레시피"), filename, saved: savedFile === fileKey, image: result.path, cameraId: '', kind: 'std', save: download, cube: cubeText })}>{t("카메라에 넣기")}</button>}
          <p className="rcp-filename"><code>{filename}</code></p>
          {isMobileApp() && <CameraRegister t={t} filename={filename} format="std" ready={!!look} getCube={cubeText}/>}
          <p className="rcp-hint">{t("그레인·샤프니스·노이즈 감소·명료도와 노출 보정은 카메라에서 맞추세요.")}</p>
        </div>
        <p className="rcp-notice" role="status" aria-live="polite">{notice}</p>
      </aside>
    </div>
    {importOpen && <ImportDialog t={t} onClose={() => setImportOpen(false)} onAdopt={adopt}/>}
    {mineOpen && <MyRecipesDialog t={t} recipes={recipes} activeId={draft.id} onClose={() => setMineOpen(false)}
      onOpen={r => { if (!confirmLeave()) return; setDraft(fromSaved(r)); setDirty(false); setNotice(''); setMineOpen(false) }}
      onExport={() => void exportBackup()} onImport={() => backupInput.current?.click()}/>}
  </div>
}

/** Saved recipes in a layer over the page, with the backup buttons. */
function MyRecipesDialog({ t, recipes, activeId, onClose, onOpen, onExport, onImport }: { t: Translate; recipes: SavedRecipe[]; activeId?: string; onClose: () => void; onOpen: (r: SavedRecipe) => void; onExport: () => void; onImport: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} className="rcp-dialog rcp-mine" aria-label={t("내 레시피")} onClose={onClose} onClick={e => { if (e.target === dialog.current) dialog.current?.close() }}>
    <button type="button" className="rcp-dialog-close" aria-label={t("닫기")} onClick={() => dialog.current?.close()}>×</button>
    <h2>{t("내 레시피")} <small>{recipes.length}</small></h2>
    {recipes.length ? <ul className="rcp-mine-list">{recipes.map(r => <li key={r.id}><button type="button" className={r.id === activeId ? 'active' : ''} aria-current={r.id === activeId || undefined} onClick={() => onOpen(r)}>
      <strong>{r.name}</strong><small>{simNames[r.settings.base]}{r.source?.site ? ' · ' + r.source.site : ''} · {r.updatedAt.slice(0, 10)}</small></button></li>)}</ul>
      : <p className="rcp-empty">{t("저장한 레시피가 여기에 모여요. 추천 레시피를 바꿔 저장하거나 FUJISTYLE 링크로 가져와 보세요.")}</p>}
    <p className="rcp-hint">{t("내 레시피는 이 브라우저에 저장돼요. 다른 기기에서도 쓰려면 백업 파일로 옮기세요.")}</p>
    <div className="rcp-dialog-actions"><button type="button" disabled={!recipes.length} onClick={onExport}>{t("백업 저장")}</button><button type="button" onClick={onImport}>{t("백업 불러오기")}</button></div>
  </dialog>
}

function ImportDialog({ t, onClose, onAdopt }: { t: Translate; onClose: () => void; onAdopt: (p: ParsedRecipe, meta: { name?: string; source?: RecipeSource }) => void }) {
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [found, setFound] = useState<{ parsed: ParsedRecipe; name?: string; source?: RecipeSource }>()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  const isLink = /^\s*https?:\/\//i.test(input)

  async function read() {
    setError(''); setFound(undefined)
    if (!isLink) { setFound({ parsed: parseRecipeFields(fieldsFromText(input)), source: { site: t("붙여 넣은 글") } }); return }
    setBusy(true)
    try {
      const response = await fetch(serverUrl('/api/recipe-import?url=' + encodeURIComponent(input.trim())))
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error === 'unsupported_url' ? t("FUJISTYLE 링크를 붙여 넣어 주세요. 다른 곳의 레시피는 설정 글을 복사해 붙여 넣으세요.")
        : data.error === 'not_found' ? t("레시피 페이지를 찾지 못했어요. 링크를 확인해 주세요.") : data.error === 'rate_limited' ? t("잠시 후 다시 시도해 주세요.") : t("레시피를 읽지 못했어요. 설정 글을 복사해 붙여 넣어 주세요."))
      setFound({ parsed: parseRecipeFields(data.fields || []), name: data.name, source: { site: 'FUJISTYLE', url: data.url, author: data.author, name: data.name } })
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }

  const p = found?.parsed, s = p?.settings
  return <dialog ref={dialog} className="rcp-dialog" aria-label={t("레시피 가져오기")} onClose={onClose}>
    <button type="button" className="rcp-dialog-close" aria-label={t("닫기")} onClick={() => dialog.current?.close()}>×</button>
    <h2>{t("레시피 가져오기")}</h2>
    <p>{t("FUJISTYLE 레시피 링크를 붙여 넣거나, Fuji X Weekly 등의 레시피 설정 글(“Highlight: -1” 같은 줄)을 그대로 붙여 넣으세요.")} <a href={FUJISTYLE_RECIPES} target="_blank" rel="noreferrer">{t("FUJISTYLE 레시피 둘러보기 ↗")}</a></p>
    <textarea rows={6} value={input} placeholder={'https://www.fujistyleapp.com/fujifilm-recipes/…\n\nFilm Simulation: Classic Chrome\nDynamic Range: DR400\nHighlight: -1 …'} onChange={e => { setInput(e.target.value); setFound(undefined) }}/>
    <div className="rcp-dialog-actions"><button type="button" className="primary" disabled={!input.trim() || busy} onClick={() => void read()}>{busy ? t("읽는 중…") : t("읽기")}</button></div>
    {error && <p className="rcp-error">{error}</p>}
    {p && (s ? <div className="rcp-found">
      <strong>{found?.name || t("가져온 레시피")}{found?.source?.author ? ` · ${found.source.author}` : ''}</strong>
      <table><tbody>
        <tr><th>{t("필름 시뮬레이션")}</th><td>{simNames[s.base]}</td></tr>
        <tr><th>DR</th><td>{s.dr}</td></tr>
        <tr><th>{t("하이라이트")} / {t("섀도우")}</th><td>{signed(s.highlight)} / {signed(s.shadow)}</td></tr>
        <tr><th>{t("컬러")}</th><td>{signed(s.color)}</td></tr>
        <tr><th>{t("컬러 크롬")}</th><td>{[t("끔"), t("약"), t("강")][s.chrome]}</td></tr>
        <tr><th>{t("컬러 크롬 FX 블루")}</th><td>{[t("끔"), t("약"), t("강")][s.fxBlue ?? 0]}</td></tr>
        <tr><th>WB</th><td>{s.kelvin ? `${s.kelvin}K` : t("오토")} · R{signed(s.wbR)} B{signed(s.wbB)}</td></tr>
        {p.exposure && <tr><th>{t("노출 보정")}</th><td>{p.exposure}</td></tr>}
        {!!p.notInLut.length && <tr><th>{t("LUT에서 제외")}</th><td>{p.notInLut.map(f => `${f.label} ${f.value}`).join(' · ')}</td></tr>}
      </tbody></table>
      <button type="button" className="primary" onClick={() => onAdopt(p, { name: found?.name, source: found?.source })}>{t("편집기로 가져오기")}</button>
    </div> : <p className="rcp-error">{p.unsupportedSimulation ? t("‘{0}’ 대신 다른 필름 시뮬레이션을 골라 주세요 (흑백·Nostalgic Neg 등은 쓸 수 없어요).", [p.unsupportedSimulation]) : t("필름 시뮬레이션을 찾지 못했어요.")}</p>)}
  </dialog>
}
