import { useEffect, useRef, useState } from 'react'
import type { Catalog, Stock } from './types'
import type { Locale, Translate } from './i18n'
import { isApp, serverUrl } from './platform.ts'
import { CameraRegister } from './CameraRegister'
import { CAMERA_STORAGE_KEY, RECOMMENDED_LOOKS } from './lookSelection'
import { EASY_GROUPS, RECIPE_COVER, type EasyGroup } from './easyCuration'
import { easyCameraId, easyFilename } from './easyNames.ts'
import { OPEN_APP_PROMO } from './AppPromo'
import { PutGuide, PutHead } from './PutGuide'
export { easyFilename }
import './easyMode.css'

type Screen = 'home' | 'look' | 'get' | 'put'
const EASY_CAMERA_KEY = CAMERA_STORAGE_KEY

const img = (sample: string, id: string) => serverUrl(`/easy/img/${sample}__${id}.jpg`)

/** Before/after slider: drag anywhere on the photo. */
function Compare({ before, after, left, right, alt }: { before: string; after: string; left: string; right: string; alt: string }) {
  const [split, setSplit] = useState(50)
  useEffect(() => setSplit(50), [before])
  function drag(e: React.PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect()
    setSplit(Math.max(0, Math.min(100, (e.clientX - r.left) / r.width * 100)))
  }
  return <div className="easy-compare" onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); drag(e) }} onPointerMove={e => { if (e.buttons) drag(e) }}>
    <img src={before} alt={left} draggable={false}/>
    <div className="after" style={{ clipPath: `inset(0 0 0 ${split}%)` }}><img src={after} alt={alt} draggable={false}/></div>
    <span className="line" style={{ left: `${split}%` }}/><span className="knob" style={{ left: `${split}%` }}>⇆</span>
    <span className="tag left">{left}</span><span className="tag right">{right}</span>
  </div>
}

export function EasyMode({ catalog, locale, t, download, cube, openStudio, openRecipes }: {
  catalog: Catalog; locale: Locale; t: Translate
  /** Saves the look's file for the camera ('' when the look has one file for every body); resolves with the saved file name. */
  download: (lookId: string, cameraId: string, kind: 'std' | 'vlog') => Promise<string>
  /** The same file as text, for writing it straight to a camera from the desktop app. */
  cube: (lookId: string, cameraId: string, kind: 'std' | 'vlog') => Promise<string>
  openStudio: (lookId?: string, cameraId?: string) => void
  openRecipes: () => void
}) {
  const [screen, setScreen] = useState<Screen>('home')
  const [groupId, setGroupId] = useState('people')
  const [lookId, setLookId] = useState('')
  const [sampleIdx, setSampleIdx] = useState(0)
  const [zoom, setZoom] = useState('')
  useEffect(() => { if (!zoom) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setZoom('') }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [zoom])
  const [cam, setCam] = useState<string>(() => { try { return window.localStorage.getItem(EASY_CAMERA_KEY) || '' } catch { return '' } })
  const [video, setVideo] = useState(false)
  // In the desktop app the camera is written directly on the get screen; the put screen only lists the other ways.
  const app = isApp()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const top = useRef<HTMLDivElement>(null)

  const models = catalog.cameraAdapters?.models || []
  const stocks = new Map<string, Stock>([...catalog.films, ...[catalog.suppliedFuji, catalog.nikonRecipes, catalog.sonyLooks, catalog.ricohLooks, catalog.leicaLooks, catalog.sosangLooks].flatMap(g => g?.looks || []).map(l => l.stock)].map(s => [s.id, s]))
  const groups = EASY_GROUPS.map(g => ({ ...g, looks: g.looks.filter(l => stocks.has(l.id)).sort((a, b) => g.kind === 'own' ? Number(RECOMMENDED_LOOKS.includes(b.id)) - Number(RECOMMENDED_LOOKS.includes(a.id)) : 0) })).filter(g => g.looks.length)
  const group: EasyGroup = groups.find(g => g.id === groupId) || groups[0]
  const look = group.looks.find(l => l.id === lookId) || group.looks[0]
  const sample = group.samples[sampleIdx] || group.samples[0]
  const stock = stocks.get(look.id)!
  const sourceName = (id: string) => { const s = stocks.get(id); return s?.label ? t(s.label) : s?.name.replace(/ · .*$/, '') || id }
  const lookName = (l: { name: string }) => group.kind === 'brand' ? l.name : t(l.name)
  const pickMark = (id: string) => RECOMMENDED_LOOKS.includes(id) ? ` ${t('(추천)')}` : ''
  // The maker's own name, when it says more than the name already shown.
  const otherName = (l: { id: string; name: string }) => group.kind !== 'own' && sourceName(l.id) !== lookName(l) ? sourceName(l.id) : ''
  const camera = models.find(m => m.id === cam)
  // Maker colours (Fuji, Ricoh, Sony, Leica, Nikon) are one Standard file for every LUMIX body; films differ per body.
  const perCamera = stock.type !== 'supplied'
  const vlogOk = stock.type !== 'supplied'
  const kind = video && vlogOk ? 'vlog' : 'std'
  const filename = easyFilename(stock, kind)
  const shortCam = (name: string) => name.replace(/^LUMIX (DC-)?/, '')

  function show(next: Screen) { setScreen(next); setError(''); top.current?.scrollIntoView({ block: 'start' }); window.scrollTo({ top: 0, behavior: 'instant' }) }
  // Each step is a browser history entry, so the back button (and our ← buttons) return to the previous step.
  function go(next: Screen) { window.history.pushState({ easy: next }, ''); show(next) }
  const back = () => window.history.back()
  useEffect(() => {
    window.history.replaceState({ ...(window.history.state || {}), easy: 'home' }, '')
    const onPop = (e: PopStateEvent) => { const next = e.state?.easy as Screen | undefined; if (next) show(next) }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  function chooseGroup(id: string, look = '') { setGroupId(id); setLookId(look); setSampleIdx(0); go('look') }
  function chooseCam(id: string) { setCam(id); setError(''); try { window.localStorage.setItem(EASY_CAMERA_KEY, id) } catch { /* keep in memory */ } }
  useEffect(() => { setSaved('') }, [look.id, cam, kind])

  async function save() {
    if (perCamera && !cam) return setError(t('먼저 카메라를 골라 주세요.'))
    setBusy(true); setError('')
    try { setSaved(await download(look.id, perCamera ? cam : '', kind)); go('put') }
    catch (e) { setError(e instanceof Error ? e.message : t('파일을 받지 못했어요. 다시 눌러 주세요.')) }
    finally { setBusy(false) }
  }

  const Steps = ({ n }: { n: number }) => <ol className="easy-steps">{(app ? [t('고르기'), t('색'), t('넣기')] : [t('고르기'), t('색'), t('받기'), t('넣기')]).map((label, i) => <li key={label} className={i + 1 === n ? 'on' : i + 1 < n ? 'done' : undefined}><i>{i + 1 < n ? '✓' : i + 1}</i>{label}</li>)}</ol>
  const CamChips = () => <div className="easy-cams" role="radiogroup" aria-label={t('내 카메라')}>{models.map(m => <button key={m.id} type="button" role="radio" aria-checked={cam === m.id} className={cam === m.id ? 'on' : undefined} onClick={() => chooseCam(m.id)}>{shortCam(m.name)}</button>)}</div>
  const Tile = ({ g }: { g: EasyGroup }) => <button type="button" className="easy-tile" onClick={() => chooseGroup(g.id)}><img src={img(g.cover || g.samples[0], g.looks[0].id)} alt="" loading="lazy"/><span><b>{t(g.label)}</b><small>{g.kind === 'brand' ? `${t(g.hint)} · ${t('{0}가지', [g.looks.length])}` : t(g.hint)}</small></span></button>
  const situations = groups.filter(g => g.kind === 'situation'), brands = groups.filter(g => g.kind === 'brand'), own = groups.filter(g => g.kind === 'own')
  const openApp = () => window.dispatchEvent(new Event(OPEN_APP_PROMO))
  const lookCount = [...stocks.values()].filter(s => s.type !== 'bw').length
  const Top = ({ n, next }: { n: number; next?: React.ReactNode }) => <div className="easy-top"><button type="button" className="easy-btn" onClick={back}>← {t('이전')}</button><Steps n={n}/>{next || <span className="easy-btn-space"/>}</div>

  const realtime = serverUrl(`/manual/s1ii/${locale}-realtime-lut.png`)

  return <div className="easy" ref={top}>
    {screen === 'home' && <>
    <section className="easy-home">
      <div className="easy-side">
        <h1><span className="easy-word">sosang<i>.</i></span>{t('루믹스 유저를 위한 {0}가지 색상 LUT', [lookCount])}</h1>
        <p className="easy-lead">{t('사진을 보고 색을 고르면, 카메라에 넣는 방법까지 차례로 안내해요.')}</p>
        <p className="easy-data"><b>{t('sosang의 모든 색감은 눈대중으로 비슷하게 만든 것이 아니라 철저하게 데이터로 설계했어요.')}</b> {t('LUMIX 기본 색감(표준)에 맞춰 원본에 가장 가까운 색을 냈어요.')}</p>
        <div className="easy-label">{t('내 카메라')}</div>
        <CamChips/>
        {!app && <button type="button" className="easy-app" onClick={openApp}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M8 20h8M12 16v4"/></svg>
          <span><b>{t('sosang 앱')}</b><small>{t('Mac·Windows 무료')}</small></span>
          <em>{t('앱 받기')}</em>
        </button>}
      </div>
      <div className="easy-main">
        {own.map(g => <section key={g.id} className="easy-own" aria-label={t(g.label)}>
          <h3 className="easy-title">{t(g.label)} <small>{t(g.hint)}</small></h3>
          <div className="easy-strip">{g.looks.map(l => <button key={l.id} type="button" onClick={() => chooseGroup(g.id, l.id)}><img src={img(g.samples[0], l.id)} alt="" loading="lazy"/><b>{t(l.name)}{pickMark(l.id)}</b></button>)}</div>
        </section>)}
        <h3 className={`easy-title${own.length ? ' second' : ''}`}>{t('주로 무엇을 찍나요?')}</h3>
        <div className="easy-grid">{situations.map(g => <Tile key={g.id} g={g}/>)}</div>
        <h3 className="easy-title second">{t('좋아하는 카메라·필름이 있나요?')}</h3>
        <div className="easy-grid">
          {brands.map(g => <Tile key={g.id} g={g}/>)}
          <button type="button" className="easy-tile" onClick={openRecipes}><img src={img(...RECIPE_COVER)} alt="" loading="lazy"/><span><b>{t('후지 레시피 링크')}</b><small>{t('링크를 붙여 넣어 만들기')}</small></span></button>
        </div>
      </div>
    </section>
    </>}

    {screen === 'look' && <>
      <Top n={2} next={<button type="button" className="easy-btn pri" onClick={() => go('get')}>{t('이 색으로 고르기')} →</button>}/>
      <h2>{group.kind === 'situation' ? t('{0}에 어울리는 색', [t(group.label)]) : group.kind === 'own' ? t('sosang 색감 {0}가지', [group.looks.length]) : t('{0} {1}가지', [t(group.label), group.looks.length])}</h2>
      <div className="easy-look">
        <div className="easy-stage">
          <Compare before={img(sample, 'orig')} after={img(sample, look.id)} left={t('원래')} right={lookName(look)} alt={look.name}/>
          {group.samples.length > 1 && <div className="easy-samples" role="group" aria-label={t('다른 사진으로 보기')}>{group.samples.map((s, i) => <button key={s} type="button" aria-pressed={i === sampleIdx} className={i === sampleIdx ? 'on' : undefined} onClick={() => setSampleIdx(i)}><img src={img(s, look.id)} alt="" loading="lazy"/></button>)}</div>}
        </div>
        <p className="easy-pick"><b>{lookName(look)}</b> {t(look.desc)} {otherName(look) && <em>{otherName(look)}</em>}</p>
        <div className="easy-cards">{group.looks.map((l, i) => <button key={l.id} type="button" aria-pressed={l.id === look.id} className={l.id === look.id ? 'on' : undefined} onClick={e => { setLookId(l.id); e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }) }}>
          <i className="easy-thumb"><img src={img(sample, l.id)} alt="" loading="lazy"/>{otherName(l) && <span className="easy-band">{otherName(l)}</span>}</i>
          <span><b>{lookName(l)}{group.kind === 'own' && pickMark(l.id)}{i === 0 && group.kind === 'situation' && <em> · {t('추천')}</em>}</b><small>{t(l.desc)}</small></span>
        </button>)}</div>
      </div>
      <div className="easy-foot"><button type="button" className="easy-btn" onClick={back}>← {t('이전')}</button><span>{sourceName(look.id)}</span><button type="button" className="easy-btn pri" onClick={() => go('get')}>{t('이 색으로 고르기')} →</button></div>
      <button type="button" className="easy-link" onClick={() => openStudio(look.id, cam || undefined)}>{t('내 사진으로 보기')} →</button>
    </>}

    {screen === 'get' && <>
      <Top n={3} next={saved && !app ? <button type="button" className="easy-btn pri" onClick={() => go('put')}>{t('넣는 방법 보기')} →</button> : undefined}/>
      <h2>{app ? t('카메라에 넣기') : perCamera ? t('내 카메라용 파일 받기') : t('파일 받기')}</h2>
      <div className="easy-getgrid">
      <figure className="easy-final"><img src={img(sample, look.id)} alt={lookName(look)}/><figcaption><span>{t(group.label)}</span><b>{lookName(look)}</b>{otherName(look) && <small>{otherName(look)}</small>}</figcaption></figure>
      <div>
      {app ? <div className="easy-box easy-app-put">
        {perCamera && <p className="easy-note first">{camera ? t('{0}용 파일로 넣어요.', [shortCam(camera.name)]) : t('목록을 읽으면 연결한 카메라에 맞는 파일을 골라요.')}</p>}
        <CameraRegister t={t} filename={filename} format={kind} ready getCube={() => cube(look.id, perCamera ? cam : '', kind)}
          onCamera={model => { if (perCamera) chooseCam(easyCameraId(model, models.map(m => m.id))) }}
          labels={{ read: t('카메라에 넣기'), card: cam === 'S9' || cam === 'DC-L10' ? { button: t('SD 카드 설정 파일에 넣기'),
            help: t('USB로 연결이 안 되면 SD 카드로도 넣을 수 있어요. 카메라 메뉴의 [카메라 설정을 저장/복원] → [저장]으로 설정을 카드에 저장하고, 카드를 컴퓨터에 꽂은 뒤 아래 버튼을 눌러요. 다 넣으면 카드를 카메라에 다시 넣고 [로드]로 불러오세요.') } : null }}/>
        {perCamera && camera?.cameraUse === 'post-only' && <p className="easy-note">{t('GH6은 카메라 안에서 바로 색을 입히지 못해요. 이 파일은 컴퓨터 편집 프로그램에서 쓰는 용도예요.')}</p>}
        <p className="easy-kind"><span>{kind === 'vlog' ? t('V-Log 영상용') : t('사진용')}{!perCamera && ` · ${t('모든 루믹스 공통')}`}</span>
          {vlogOk && <button type="button" className="easy-link inline" onClick={() => setVideo(v => !v)}>{video ? t('사진용') : t('V-Log 영상용')}</button>}</p>
        {error && <p className="easy-error" role="alert">{error}</p>}
        <p className="easy-alt"><button type="button" className="easy-link inline" disabled={busy || (perCamera && !cam)} onClick={() => void save()}>{busy ? t('받는 중…') : t('파일로 저장')}</button>
          <button type="button" className="easy-link inline" onClick={() => go('put')}>{t('SD 카드나 휴대폰으로 넣기')}</button></p>
        <ol className="easy-appsteps">
          <li><b>{t('카메라를 USB로 연결')}</b><p>{t('카메라의 USB 모드는 PC(Tether), L10·S9은 LUMIX Lab으로 두세요.')}</p></li>
          <li><b>{t('[카메라에 넣기] 누르기')}</b><p>{t('LUT 목록이 나오면 칸을 고르고 넣어요.')}</p></li>
          <li className="with-shot"><button type="button" className="shot" onClick={() => setZoom(realtime)} aria-label={t('크게 보기')}><img src={realtime} alt="" loading="lazy"/></button>
            <b>{t('실시간 LUT에서 선택')}</b><p>{t('사진 스타일 → 실시간 LUT')}</p></li>
        </ol>
        {perCamera && <details className="easy-help"><summary>{t('카메라를 직접 고르기')}</summary><CamChips/></details>}
      </div> : <>
      {perCamera && <><div className="easy-label first">{t('내 카메라')}</div><CamChips/></>}
      <div className="easy-box">
        <div className="easy-file"><b>{lookName(look)}{otherName(look) && <span> · {otherName(look)}</span>}</b><code>{filename}</code></div>
        <button type="button" className="easy-btn pri wide" disabled={busy || (perCamera && !cam)} onClick={() => void save()}>{busy ? t('받는 중…') : !perCamera || cam ? `↓ ${t('파일 받기')}` : t('카메라를 먼저 골라 주세요')}</button>
        {error && <p className="easy-error" role="alert">{error}</p>}
        {perCamera && camera?.cameraUse === 'post-only' && <p className="easy-note">{t('GH6은 카메라 안에서 바로 색을 입히지 못해요. 이 파일은 컴퓨터 편집 프로그램에서 쓰는 용도예요.')}</p>}
        <p className="easy-kind"><span>{kind === 'vlog' ? t('V-Log 영상용') : t('사진용')}{!perCamera && ` · ${t('모든 루믹스 공통')}`}</span>
          {vlogOk && <button type="button" className="easy-link inline" onClick={() => setVideo(v => !v)}>{video ? t('사진용') : t('V-Log 영상용')}</button>}</p>
      </div></>}
      </div>
      </div>
      <div className="easy-foot"><button type="button" className="easy-btn" onClick={back}>← {t('이전')}</button><span>{perCamera ? (camera ? camera.name : t('카메라를 골라 주세요')) : t('모든 루믹스 공통')}</span>{saved && !app ? <button type="button" className="easy-btn pri" onClick={() => go('put')}>{t('넣는 방법 보기')} →</button> : app ? <button type="button" className="easy-btn pri" onClick={() => { setLookId(''); go('home') }}>{t('다른 색 더 고르기')}</button> : <span/>}</div>
    </>}

    {screen === 'put' && <>
      <Top n={app ? 3 : 4} next={<button type="button" className="easy-btn pri" onClick={() => { setLookId(''); go('home') }}>{t('다른 색 더 고르기')}</button>}/>
      <PutHead t={t} info={{ title: lookName(look), filename: saved || filename, saved: !!saved, image: img(sample, look.id), cameraId: perCamera ? cam : '', cameraName: perCamera ? camera?.name : undefined, postOnly: perCamera && camera?.cameraUse === 'post-only', kind }}/>
      <PutGuide filename={saved || filename} cameraId={cam} kind={kind} locale={locale} t={t}/>
      <div className="easy-foot"><button type="button" className="easy-btn" onClick={back}>← {t('이전')}</button><span/><button type="button" className="easy-btn pri" onClick={() => { setLookId(''); go('home') }}>{t('다른 색 더 고르기')}</button></div>
    </>}
    {zoom && <div className="easy-zoom" role="dialog" aria-modal="true" onClick={() => setZoom('')}><img src={zoom} alt=""/><button type="button" className="easy-zoom-close" aria-label={t('닫기')}>×</button></div>}
  </div>
}
