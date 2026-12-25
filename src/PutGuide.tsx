import { useEffect, useState } from 'react'
import type { Locale, Translate } from './i18n'
import { isApp, serverUrl } from './platform.ts'
import { OPEN_APP_PROMO } from './AppPromo'
import { CameraRegister } from './CameraRegister'
import './easyMode.css'

type How = 'app' | 'phone' | 'sd'
type Step = { src?: string; title: string; body?: string; shape: 'phone' | 'manual' | 'wide'; action?: boolean }

/** The look a "put on camera" screen is about, whichever tab it was opened from. */
export type PutInfo = {
  title: string
  filename: string
  saved: boolean
  image?: string
  /** Camera the file is made for; empty for files every LUMIX shares. */
  cameraId: string
  cameraName?: string
  postOnly?: boolean
  kind: 'std' | 'vlog'
  zip?: boolean
  save: () => Promise<boolean>
  /** The LUT text itself, for the desktop app, which writes it to the camera. */
  cube?: () => Promise<string>
}

const touch = () => typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 820px), (pointer: coarse)').matches

/** How to get a downloaded file into the camera: three ways, one row of steps each. Shared by easy mode, the studio and the recipes. */
export function PutGuide({ filename, cameraId, kind, locale, t }: { filename: string; cameraId: string; kind: 'std' | 'vlog'; locale: Locale; t: Translate }) {
  // On a phone the phone method (LUMIX Lab) comes first; on a computer the app.
  const app = isApp(), phoneFirst = touch()
  const [how, setHow] = useState<How>(app ? 'sd' : phoneFirst ? 'phone' : 'app')
  const [zoom, setZoom] = useState('')
  useEffect(() => { if (!zoom) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setZoom('') }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [zoom])
  const lab = (n: number) => serverUrl(`/easy/howto/lab${n}.jpg`)
  const manual = (n: number) => serverUrl(`/manual/s1ii/${locale}-library-0${n}.png`)
  const use: Step = { src: serverUrl(`/manual/s1ii/${locale}-realtime-lut.png`), title: t('실시간 LUT에서 선택'), body: t('사진 스타일 → 실시간 LUT'), shape: 'manual' }
  const steps: Record<How, Step[]> = {
    app: [
      { title: t('sosang 앱 설치'), body: t('Mac·Windows 무료'), shape: 'manual', action: true },
      { title: t('카메라를 USB로 연결'), body: t('카메라의 USB 모드는 PC(Tether), L10·S9은 LUMIX Lab으로 두세요.'), shape: 'manual' },
      { src: serverUrl(`/easy/howto/app3-${locale}.jpg`), title: t('LUT 관리에서 파일 넣기'), body: t('{0} 를 끌어다 놓고 [카메라에 넣기]', [filename]), shape: 'wide' },
      use,
    ],
    phone: [
      { src: lab(1), title: t('LUMIX Lab에서 카메라 연결'), body: cameraId === 'S9' || cameraId === 'DC-L10' ? t('S9·L10은 블루투스나 USB로 연결해요.') : undefined, shape: 'phone' },
      { src: lab(3), title: t('LUT 탭에서 가져오기'), body: kind === 'vlog' ? t('받은 .cube를 고르고 [설정]') : t('받은 파일을 고르고 사진 스타일을 “표준”으로 맞춘 뒤 [설정]'), shape: 'phone' },
      { src: lab(4), title: t('≡ → 카메라로 전송'), shape: 'phone' },
      { src: lab(5), title: t('넣을 자리 고르기'), body: t('번호와 칸을 고르고 [설정]'), shape: 'phone' },
      use,
    ],
    sd: [
      { src: serverUrl('/easy/howto/sd1.jpg'), title: t('카드에 파일 복사'), body: t('폴더 안이 아니라 카드를 열면 바로 보이는 곳에 넣어요.', [filename]), shape: 'wide' },
      { src: manual(1), title: t('LUT 라이브러리 열기'), body: t('MENU/SET → 사용자 → 이미지 품질'), shape: 'manual' },
      { src: manual(2), title: t('넣을 칸 고르기'), body: t('이미 있는 칸은 덮어써요.'), shape: 'manual' },
      { src: manual(3), title: t('로드 선택'), shape: 'manual' },
      { src: manual(4), title: t('카드 슬롯 선택'), shape: 'manual' },
      { src: manual(5), title: t('파일 골라 넣기'), body: t('MENU/SET을 누르면 들어가요.'), shape: 'manual' },
      use,
    ],
  }
  const ways: [How, string, string][] = [['app', t('sosang 앱으로'), t('USB 케이블로 연결')], ['phone', t('휴대폰으로'), t('LUMIX Lab 앱으로 전송')], ['sd', t('SD 카드로'), t('컴퓨터에서 카드로 복사')]]
  const order: How[] = phoneFirst ? ['phone', 'sd', 'app'] : ['app', 'phone', 'sd']
  return <>
    <div className="easy-seg" role="tablist" aria-label={t('카메라에 넣기')}>{order.filter(id => !app || id !== 'app').map(id => ways.find(w => w[0] === id)!).map(([id, label, sub]) => <button key={id} type="button" role="tab" aria-selected={how === id} className={how === id ? 'on' : undefined} onClick={() => setHow(id)}><b>{label}</b><small>{sub}</small></button>)}</div>
    <ol className={`easy-howto n${steps[how].length} ${how}`}>{steps[how].map((step, i) => <li key={i} className={step.src ? undefined : 'plain'}>
      <div><b><span className="n">{i + 1}</span>{step.title}</b>{step.body && <p>{step.body}</p>}
        {step.action && <button type="button" className="easy-btn pri" onClick={() => window.dispatchEvent(new Event(OPEN_APP_PROMO))}>{t('앱 받기')}</button>}</div>
      {step.src && <button type="button" className="shot" onClick={() => setZoom(step.src!)} aria-label={`${step.title} · ${t('크게 보기')}`}><img className={step.shape} src={step.src} alt="" loading="lazy"/></button>}</li>)}</ol>
    <div className="easy-helps">
      <details className="easy-help"><summary>{t('파일이 안 보여요')}</summary><p>{t('① 압축 파일(.zip)이 아니라 .cube 파일인지 ② 카드 맨 처음 화면에 있는지 ③ 이름이 영문·숫자로만 되어 있는지 확인해 보세요. LUMIX Lab은 파일 이름에 한글이 있으면 못 읽어요.')}</p></details>
      <details className="easy-help"><summary>{t('찍어도 색이 그대로예요')}</summary><p>{kind === 'vlog' ? t('카메라가 V-Log인지, LUT 강도가 100%인지 확인해 보세요.') : t('JPG로 찍어야 색이 남아요(RAW만 찍으면 안 남아요). 사진 스타일이 표준인지, LUT 강도가 100%인지 확인해 보세요.')}</p></details>
    </div>
    {zoom && <div className="easy-zoom" role="dialog" aria-modal="true" onClick={() => setZoom('')}><img src={zoom} alt=""/><button type="button" className="easy-zoom-close" aria-label={t('닫기')}>×</button></div>}
  </>
}

/** Name, file and camera of the look above the steps, with the notes a wrong setting would break. */
export function PutHead({ info, busy, onSave, t }: { info: Omit<PutInfo, 'save'>; busy?: boolean; onSave?: () => void; t: Translate }) {
  return <>
    <div className="put-head">{info.image && <img src={info.image} alt=""/>}<h2>{info.title}</h2>
      {info.saved ? <span className="put-file">✓ {info.filename}</span> : <><code>{info.filename}</code>{onSave && <button type="button" className="easy-btn pri" disabled={busy} onClick={onSave}>{busy ? t('받는 중…') : `↓ ${t('파일 받기')}`}</button>}</>}
      <small>{info.cameraName || t('모든 루믹스 공통')}</small></div>
    {info.postOnly && <p className="easy-note">{t('GH6은 카메라 안에서 바로 색을 입히지 못해요. 이 파일은 컴퓨터 편집 프로그램에서 쓰는 용도예요.')}</p>}
    {info.kind === 'vlog' && !info.zip && <p className="easy-note">{t('V-Log 동영상용 파일이에요. 카메라를 V-Log로 두고 쓰세요.')}</p>}
    {info.zip && <p className="easy-note">{t('LUMIX Lab에는 ZIP을 풀어 .cube를 넣으세요.')}</p>}
  </>
}

/** "Put on camera" opened from the studio or the recipes; going back returns to the same look. */
export function PutScreen({ info, hidden, locale, t, onBack, onSaved }: { hidden?: boolean; info: PutInfo; locale: Locale; t: Translate; onBack: () => void; onSaved: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => setError(''), [info.filename])
  async function save() {
    setBusy(true); setError('')
    try { if (await info.save()) onSaved() } catch (e) { setError(e instanceof Error ? e.message : t('파일을 받지 못했어요. 다시 눌러 주세요.')) }
    finally { setBusy(false) }
  }
  const direct = isApp() && info.cube
  const guide = <PutGuide filename={info.zip ? info.filename.replace(/\.zip$/, '.cube') : info.filename} cameraId={info.cameraId} kind={info.kind} locale={locale} t={t}/>
  return <div className="easy put-screen" hidden={hidden}>
    <div className="easy-top"><button type="button" className="easy-btn" onClick={onBack}>← {t('이전')}</button><strong>{t('카메라에 넣기')}</strong><span className="easy-btn-space"/></div>
    <PutHead info={direct ? { ...info, image: undefined } : info} busy={busy} onSave={direct ? undefined : () => void save()} t={t}/>
    {direct ? <>
      <div className={info.image ? 'easy-getgrid' : undefined}>
      {info.image && <figure className="easy-final"><img src={info.image} alt=""/></figure>}
      <div className="easy-box easy-app-put"><CameraRegister t={t} filename={info.filename.replace(/\.zip$/, '.cube')} format={info.zip ? 'zip' : info.kind} ready getCube={info.cube!} labels={{ read: t('카메라에 넣기'), card: { button: t('SD 카드 설정 파일에 넣기'), help: t('카드의 카메라 설정 파일에 넣고, 카메라에서 [로드]로 불러와요.') } }}/></div></div>
      <details className="easy-help put-other"><summary>{t('SD 카드나 휴대폰으로 넣기')}</summary>
        <p className="put-file-row"><button type="button" className="easy-btn" disabled={busy} onClick={() => void save()}>{busy ? t('받는 중…') : info.saved ? t('다시 받기') : `↓ ${t('파일 받기')}`}</button>{error && <span className="easy-error" role="alert">{error}</span>}</p>
        {guide}</details>
    </> : <>{error && <p className="easy-error" role="alert">{error}</p>}{guide}</>}
  </div>
}
