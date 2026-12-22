import { useEffect, useRef, useState } from 'react'
import type { Catalog, Stock } from './types'
import type { Locale, Translate } from './i18n'
import { isApp, serverUrl } from './platform.ts'
import { CameraRegister } from './CameraRegister'
import { CAMERA_STORAGE_KEY } from './lookSelection'
import { EASY_GROUPS, RECIPE_COVER, type EasyGroup } from './easyCuration'
import { easyCameraId, easyFilename } from './easyNames.ts'
import { OPEN_APP_PROMO } from './AppPromo'
export { easyFilename }
import './easyMode.css'

type Screen = 'home' | 'look' | 'get' | 'put'
type How = 'app' | 'phone' | 'sd'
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
  const [groupId, setGroupId] = useState(EASY_GROUPS[0].id)
  const [lookId, setLookId] = useState('')
  const [sampleIdx, setSampleIdx] = useState(0)
  const [zoom, setZoom] = useState('')
  useEffect(() => { if (!zoom) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setZoom('') }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [zoom])
  const [cam, setCam] = useState<string>(() => { try { return window.localStorage.getItem(EASY_CAMERA_KEY) || '' } catch { return '' } })
  const [video, setVideo] = useState(false)
  // On a phone the phone method (LUMIX Lab) comes first; on a computer the app.
  // In the desktop app the camera is written directly on the get screen; the put screen only lists the other ways.
  const app = isApp()
  const [how, setHow] = useState<How>(() => app ? 'sd' : typeof window !== 'undefined' && window.matchMedia?.('(max-width: 820px), (pointer: coarse)').matches ? 'phone' : 'app')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const top = useRef<HTMLDivElement>(null)

  const models = catalog.cameraAdapters?.models || []
  const stocks = new Map<string, Stock>([...catalog.films, ...[catalog.suppliedFuji, catalog.nikonRecipes, catalog.sonyLooks, catalog.ricohLooks, catalog.leicaLooks].flatMap(g => g?.looks || []).map(l => l.stock)].map(s => [s.id, s]))
  const groups = EASY_GROUPS.map(g => ({ ...g, looks: g.looks.filter(l => stocks.has(l.id)) })).filter(g => g.looks.length)
  const group: EasyGroup = groups.find(g => g.id === groupId) || groups[0]
  const look = group.looks.find(l => l.id === lookId) || group.looks[0]
  const sample = group.samples[sampleIdx] || group.samples[0]
  const stock = stocks.get(look.id)!
  const sourceName = (id: string) => stocks.get(id)?.name.replace(/ · .*$/, '') || id
  const lookName = (l: { name: string }) => group.kind === 'situation' ? t(l.name) : l.name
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
  const situations = groups.filter(g => g.kind === 'situation'), brands = groups.filter(g => g.kind === 'brand')
  const openApp = () => window.dispatchEvent(new Event(OPEN_APP_PROMO))
  const lookCount = [...stocks.values()].filter(s => s.type !== 'bw').length
  const Top = ({ n, next }: { n: number; next?: React.ReactNode }) => <div className="easy-top"><button type="button" className="easy-btn" onClick={back}>← {t('이전')}</button><Steps n={n}/>{next || <span className="easy-btn-space"/>}</div>

  const lab = (n: number) => serverUrl(`/easy/howto/lab${n}.jpg`)
  const manual = (n: number) => serverUrl(`/manual/s1ii/${locale}-library-0${n}.png`)
  const realtime = serverUrl(`/manual/s1ii/${locale}-realtime-lut.png`)
  const bt = cam === 'S9' || cam === 'DC-L10'
  const steps: Record<How, [string | null, string, string, 'phone' | 'manual' | 'wide'][]> = {
    app: [
      [null, t('sosang 앱 설치'), t('Mac·Windows용 무료 앱이에요.'), 'manual'],
      [null, t('카메라를 USB로 연결'), t('카메라의 USB 모드를 PC(Tether)로 두고 연결해요. L10·S9은 LUMIX Lab으로 두세요.'), 'manual'],
      [serverUrl(`/easy/howto/app3-${locale}.jpg`), t('LUT 관리에서 파일 넣기'), t('{0} 를 ‘내 LUT 넣기’에 끌어다 놓고 [카메라에 넣기]를 눌러요. SD 카드는 필요 없어요.', [filename]), 'wide'],
      [realtime, t('카메라에서 골라 쓰기'), t('사진 스타일 → 실시간 LUT에서 방금 넣은 색을 고르세요.'), 'manual'],
    ],
    phone: [
      [lab(1), t('LUMIX Lab 앱에서 카메라 연결'), bt ? t('앱 아래 [카메라] 탭에서 내 카메라를 연결해 두세요. S9·L10은 블루투스나 USB로 연결해요.') : t('앱 아래 [카메라] 탭에서 내 카메라를 연결해 두세요.'), 'phone'],
      [lab(3), t('LUT 탭 → 오른쪽 위 가져오기'), t('방금 받은 .cube를 고르고, 사진 스타일은 “표준” 그대로 둔 채 [설정]을 눌러요.'), 'phone'],
      [lab(4), t('목록에서 ≡ → [카메라로 전송]'), t('방금 들어온 LUT 오른쪽 ≡를 누르고 [카메라로 전송]. 와이파이로 카메라에 자동 연결돼요.'), 'phone'],
      [lab(5), t('넣을 자리 고르고 [설정]'), t('카메라 LUT 목록의 번호와 칸을 고르고 [설정]. “LUT이 카메라로 전송되었습니다”가 뜨면 끝이에요.'), 'phone'],
      [realtime, t('카메라에서 골라 쓰기'), t('사진 스타일 → 실시간 LUT에서 방금 넣은 색을 고르세요.'), 'manual'],
    ],
    sd: [
      [serverUrl('/easy/howto/sd1.jpg'), t('카드를 컴퓨터에 꽂고 첫 화면에 복사'), t('{0} 를 폴더 안이 아니라 카드 맨 처음 화면에 넣어요. DCIM·PRIVATE 폴더와 나란히 있으면 돼요.', [filename]), 'wide'],
      [manual(1), t('LUT 라이브러리 열기'), t('MENU/SET → 사용자 → 이미지 품질 → LUT 라이브러리'), 'manual'],
      [manual(2), t('등록할 칸 선택'), t('빈 칸을 고르세요. 이미 있는 칸을 고르면 덮어써요.'), 'manual'],
      [manual(3), t('로드 선택'), t('고른 칸에서 [로드]를 실행해요.'), 'manual'],
      [manual(4), t('카드 슬롯 선택'), t('파일을 넣은 카드 슬롯을 골라요.'), 'manual'],
      [manual(5), t('파일 고르고 등록'), t('방금 넣은 파일을 고르고 MENU/SET으로 등록해요.'), 'manual'],
      [realtime, t('카메라에서 골라 쓰기'), t('사진 스타일 → 실시간 LUT에서 방금 등록한 색을 고르세요.'), 'manual'],
    ],
  }
  const captions: Record<How, string> = {
    app: t('앱 화면은 Mac·S1II 기준이에요. 카메라 메뉴는 실시간 LUT가 있는 루믹스면 모두 같아요.'),
    phone: t('앱 화면은 iPhone·S1II 기준이에요. 카메라 메뉴는 실시간 LUT가 있는 루믹스면 모두 같아요.'),
    sd: t('카메라 메뉴 그림은 파나소닉 S1II 공식 설명서 화면이에요. 실시간 LUT가 있는 루믹스면 모두 같아요.'),
  }

  const studioMore = (where: 'side' | 'main') => <button type="button" className={`easy-more in-${where}`} onClick={() => openStudio()}>
    <span><b>{t('더 자세히 고르고 싶다면 스튜디오에서')}</b><small>{t('필름마다 감도별 버전, 인화지 조합, 제조사별 전체 색을 모두 볼 수 있어요. 내 사진을 올려서 비교해 볼 수도 있어요.')}</small></span>
    <em>{t('스튜디오 열기')} →</em>
  </button>

  return <div className="easy" ref={top}>
    {screen === 'home' && <>
    <button type="button" className="easy-studio" onClick={() => openStudio()}>← {t('스튜디오 열기')} <small>{t('이전 화면')}</small></button>
    <section className="easy-home">
      <div className="easy-side">
        <h1><span className="easy-word">sosang<i>.</i></span>{t('루믹스 유저를 위한 {0}가지 색상 LUT', [lookCount])}</h1>
        <p className="easy-lead">{t('사진을 보고 색을 고르면, 카메라에 넣는 방법까지 차례로 안내해요.')}</p>
        <p className="easy-data"><b>{t('sosang의 모든 색감은 눈대중으로 비슷하게 만든 것이 아니라 철저하게 데이터로 설계했어요.')}</b> {t('LUMIX 기본 색감(표준)에 맞춰 원본에 가장 가까운 색을 냈어요.')}</p>
        <div className="easy-label">{cam ? t('내 카메라 · 기억해 둘게요') : t('내 카메라 (나중에 골라도 돼요)')}</div>
        <CamChips/>
        {!app && <button type="button" className="easy-app" onClick={openApp}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M8 20h8M12 16v4"/></svg>
          <span><b>{t('sosang 앱 · Mac·Windows 무료')}</b><small>{t('USB로 연결한 카메라에 SD 카드 없이 LUT를 넣어요.')}</small></span>
          <em>{t('앱 받기')}</em>
        </button>}
        {studioMore('side')}
      </div>
      <div className="easy-main">
        <h3 className="easy-title">{t('무엇을 주로 찍으세요?')}</h3>
        <div className="easy-grid">{situations.map(g => <Tile key={g.id} g={g}/>)}</div>
        <h3 className="easy-title second">{t('좋아하는 카메라·필름 색이 있다면')}</h3>
        <div className="easy-grid">
          {brands.map(g => <Tile key={g.id} g={g}/>)}
          <button type="button" className="easy-tile" onClick={openRecipes}><img src={img(...RECIPE_COVER)} alt="" loading="lazy"/><span><b>{t('후지 레시피 링크')}</b><small>{t('링크를 붙여 넣어 만들기')}</small></span></button>
        </div>
        {studioMore('main')}
      </div>
    </section>
    </>}

    {screen === 'look' && <>
      <Top n={2} next={<button type="button" className="easy-btn pri" onClick={() => go('get')}>{t('이 색으로 할게요')} →</button>}/>
      <h2>{group.kind === 'situation' ? t('{0}에 어울리는 색', [t(group.label)]) : `${t(group.label)} ${t('{0}가지', [group.looks.length])}`}</h2>
      <p className="easy-lead">{t('가운데 선을 밀어서 원래 사진과 비교해 보세요.')}</p>
      <div className="easy-look">
        <div className="easy-stage">
          <Compare before={img(sample, 'orig')} after={img(sample, look.id)} left={t('원래')} right={lookName(look)} alt={look.name}/>
          {group.samples.length > 1 && <div className="easy-samples" role="group" aria-label={t('다른 사진으로 보기')}>{group.samples.map((s, i) => <button key={s} type="button" aria-pressed={i === sampleIdx} className={i === sampleIdx ? 'on' : undefined} onClick={() => setSampleIdx(i)}><img src={img(s, look.id)} alt="" loading="lazy"/></button>)}</div>}
        </div>
        <p className="easy-pick"><b>{lookName(look)}</b> {t(look.desc)} <em>{sourceName(look.id)}</em></p>
        <div className="easy-cards">{group.looks.map((l, i) => <button key={l.id} type="button" aria-pressed={l.id === look.id} className={l.id === look.id ? 'on' : undefined} onClick={e => { setLookId(l.id); e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }) }}>
          <i className="easy-thumb"><img src={img(sample, l.id)} alt="" loading="lazy"/><span className="easy-band">{sourceName(l.id)}</span></i>
          <span><b>{lookName(l)}{i === 0 && group.kind === 'situation' && <em> · {t('추천')}</em>}</b><small>{t(l.desc)}</small></span>
        </button>)}</div>
      </div>
      <div className="easy-foot"><button type="button" className="easy-btn" onClick={back}>← {t('이전')}</button><span>{sourceName(look.id)}</span><button type="button" className="easy-btn pri" onClick={() => go('get')}>{t('이 색으로 할게요')} →</button></div>
      <button type="button" className="easy-link" onClick={() => openStudio(look.id, cam || undefined)}>{t('내 사진으로 보기 · 전문가 모드에서 자세히')} →</button>
    </>}

    {screen === 'get' && <>
      <Top n={3} next={saved && !app ? <button type="button" className="easy-btn pri" onClick={() => go('put')}>{t('넣는 방법 보기')} →</button> : undefined}/>
      <h2>{app ? t('카메라에 넣기') : perCamera ? t('내 카메라에 맞는 파일 받기') : t('파일 받기')}</h2>
      <p className="easy-lead">{app ? (perCamera ? t('카메라를 USB로 연결하고 목록을 읽으면, 기종에 맞는 파일을 골라 바로 넣어요. SD 카드는 필요 없어요.') : t('카메라를 USB로 연결하고 목록을 읽은 뒤 바로 넣어요. 이 색은 모든 루믹스에 같은 파일을 써요.'))
        : perCamera ? t('필름 색은 카메라 기종마다 파일이 조금씩 달라요. 내 카메라를 골라 주세요.') : t('이 색은 모든 루믹스에 같은 파일을 써요. 카메라를 고르지 않아도 돼요.')}</p>
      <div className="easy-getgrid">
      <figure className="easy-final"><img src={img(sample, look.id)} alt={lookName(look)}/><figcaption><span>{t(group.label)}</span><b>{lookName(look)}</b><small>{sourceName(look.id)}</small></figcaption></figure>
      <div>
      {app ? <div className="easy-box easy-app-put">
        {perCamera && <p className="easy-note first">{camera ? t('{0}용 파일로 넣어요.', [shortCam(camera.name)]) : t('목록을 읽으면 연결한 카메라에 맞는 파일을 골라요.')}</p>}
        <ol className="easy-appsteps">
          <li><b>{t('카메라를 USB로 연결')}</b><p>{t('카메라의 USB 모드를 PC(Tether)로 두고 연결해요. L10·S9은 LUMIX Lab으로 두세요.')}</p></li>
          <li><b>{t('아래 [카메라로 바로 넣기]')}</b><p>{t('카메라의 LUT 목록을 읽어 기종에 맞는 파일과 빈 칸을 골라요. [카메라에 등록]을 누르고 25초쯤 기다리면 끝이에요.')}</p></li>
          <li className="with-shot"><button type="button" className="shot" onClick={() => setZoom(realtime)} aria-label={t('크게 보기')}><img src={realtime} alt="" loading="lazy"/></button>
            <b>{t('카메라에서 골라 쓰기')}</b><p>{t('사진 스타일 → 실시간 LUT에서 방금 넣은 색을 고르세요.')}</p></li>
        </ol>
        <CameraRegister t={t} filename={filename} format={kind} ready getCube={() => cube(look.id, perCamera ? cam : '', kind)}
          onCamera={model => { if (perCamera) chooseCam(easyCameraId(model, models.map(m => m.id))) }}
          labels={{ read: t('카메라로 바로 넣기'), card: cam === 'S9' || cam === 'DC-L10' ? { button: t('SD 카드 설정 파일에 바로 등록'),
            help: t('USB로 연결이 안 되면 SD 카드로도 넣을 수 있어요. 카메라 메뉴의 [카메라 설정을 저장/복원] → [저장]으로 설정을 카드에 저장하고, 카드를 컴퓨터에 꽂은 뒤 아래 버튼을 눌러요. 다 넣으면 카드를 카메라에 다시 넣고 [로드]로 불러오세요.') } : null }}/>
        {perCamera && camera?.cameraUse === 'post-only' && <p className="easy-note">{t('GH6은 카메라 안에서 바로 색을 입히지 못해요. 이 파일은 컴퓨터 편집 프로그램에서 쓰는 용도예요.')}</p>}
        <p className="easy-note">{kind === 'vlog' ? t('V-Log 동영상용 파일이에요. 카메라를 V-Log로 두고 쓰세요.') : <>{t('사진용 파일이에요. 카메라의 사진 스타일을')} <b>{t('표준')}</b>{t('으로 두고 쓰세요.')}</>}
          {vlogOk && <> <button type="button" className="easy-link inline" onClick={() => setVideo(v => !v)}>{video ? t('사진용으로 돌아가기') : t('동영상을 V-Log로 찍으세요?')}</button></>}</p>
        {error && <p className="easy-error" role="alert">{error}</p>}
        <p className="easy-alt"><button type="button" className="easy-link inline" disabled={busy || (perCamera && !cam)} onClick={() => void save()}>{busy ? t('받는 중…') : t('파일로 저장')}</button>
          <button type="button" className="easy-link inline" onClick={() => go('put')}>{t('SD 카드나 휴대폰으로 넣기')}</button></p>
        {perCamera && <details className="easy-help"><summary>{t('카메라를 직접 고르기')}</summary><CamChips/></details>}
      </div> : <>
      {perCamera && <><div className="easy-label first">{t('내 카메라')}</div><CamChips/></>}
      <div className="easy-box">
        <div className="easy-file"><b>{lookName(look)} <span>· {sourceName(look.id)}</span></b><code>{filename}</code></div>
        <button type="button" className="easy-btn pri wide" disabled={busy || (perCamera && !cam)} onClick={() => void save()}>{busy ? t('받는 중…') : !perCamera || cam ? `↓ ${t('파일 받기')}` : t('카메라를 먼저 골라 주세요')}</button>
        {error && <p className="easy-error" role="alert">{error}</p>}
        {perCamera && camera?.cameraUse === 'post-only' && <p className="easy-note">{t('GH6은 카메라 안에서 바로 색을 입히지 못해요. 이 파일은 컴퓨터 편집 프로그램에서 쓰는 용도예요.')}</p>}
        <p className="easy-note">{kind === 'vlog' ? t('V-Log 동영상용 파일이에요. 카메라를 V-Log로 두고 쓰세요.') : <>{t('사진용 파일이에요. 카메라의 사진 스타일을')} <b>{t('표준')}</b>{t('으로 두고 쓰세요.')}</>}
          {vlogOk && <> <button type="button" className="easy-link inline" onClick={() => setVideo(v => !v)}>{video ? t('사진용으로 돌아가기') : t('동영상을 V-Log로 찍으세요?')}</button></>}</p>
      </div></>}
      </div>
      </div>
      <div className="easy-foot"><button type="button" className="easy-btn" onClick={back}>← {t('이전')}</button><span>{perCamera ? (camera ? camera.name : t('카메라를 골라 주세요')) : t('모든 루믹스 공통')}</span>{saved && !app ? <button type="button" className="easy-btn pri" onClick={() => go('put')}>{t('넣는 방법 보기')} →</button> : app ? <button type="button" className="easy-btn pri" onClick={() => { setLookId(''); go('home') }}>{t('다른 색도 넣기')}</button> : <span/>}</div>
    </>}

    {screen === 'put' && <>
      <Top n={app ? 3 : 4} next={<button type="button" className="easy-btn pri" onClick={() => { setLookId(''); go('home') }}>{t('다른 색도 넣기')}</button>}/>
      <h2>{t('카메라에 넣기')} {perCamera && camera && <span className="easy-chip">{shortCam(camera.name)}</span>}</h2>
      {saved && <p className="easy-saved">✓ {t('{0} 를 받았어요.', [saved])}</p>}
      {perCamera && camera?.cameraUse === 'post-only' && <p className="easy-note">{t('GH6은 카메라 안에서 바로 색을 입히지 못해요. 이 파일은 컴퓨터 편집 프로그램에서 쓰는 용도예요.')}</p>}
      <p className="easy-lead">{t('편한 방법 하나만 고르세요.')}</p>
      <div className="easy-seg" role="tablist">{([['app', t('sosang 앱으로'), t('USB 연결 · SD 카드 필요 없음')], ['phone', t('휴대폰으로'), t('LUMIX Lab · 컴퓨터 필요 없음')], ['sd', t('SD 카드로'), t('카드 리더기 필요')]] as const).filter(([id]) => !app || id !== 'app').map(([id, label, sub]) => <button key={id} type="button" role="tab" aria-selected={how === id} className={how === id ? 'on' : undefined} onClick={() => setHow(id)}><b>{label}</b><small>{sub}</small></button>)}</div>
      <ol className="easy-howto">{steps[how].map(([src, title, body, shape], i) => <li key={i} className={shape === 'wide' ? 'wide' : undefined}><b><span className="n">{i + 1}</span>{title}</b><p>{body}</p>
        {how === 'app' && i === 0 && <button type="button" className="easy-btn pri" onClick={openApp}>{t('앱 받기')}</button>}
        {src && <button type="button" className="shot" onClick={() => setZoom(src)} aria-label={t('크게 보기')}><img className={shape} src={src} alt="" loading="lazy"/><span className="zoom-hint">{t('크게 보기')}</span></button>}</li>)}</ol>
      <p className="easy-caption">{captions[how]}</p>
      <details className="easy-help"><summary>{t('파일이 안 보여요')}</summary><p>{t('① 압축 파일(.zip)이 아니라 .cube 파일인지 ② 카드 맨 처음 화면에 있는지 ③ 이름이 영문·숫자로만 되어 있는지 확인해 보세요. LUMIX Lab은 파일 이름에 한글이 있으면 못 읽어요.')}</p></details>
      <details className="easy-help"><summary>{t('찍었는데 색이 안 바뀌어요')}</summary><p>{t('JPG로 찍어야 색이 남아요(RAW만 찍으면 안 남아요). 사진 스타일이 표준인지, LUT 강도가 100%인지 확인해 보세요.')}</p></details>
      <div className="easy-foot"><button type="button" className="easy-btn" onClick={back}>← {t('이전')}</button><span>{t('다 넣었나요?')}</span><button type="button" className="easy-btn pri" onClick={() => { setLookId(''); go('home') }}>{t('다른 색도 넣기')}</button></div>
    </>}
    {zoom && <div className="easy-zoom" role="dialog" aria-modal="true" onClick={() => setZoom('')}><img src={zoom} alt=""/><button type="button" className="easy-zoom-close" aria-label={t('닫기')}>×</button></div>}
  </div>
}
