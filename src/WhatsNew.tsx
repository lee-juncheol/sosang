import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Locale, Translate } from './i18n'
import './lutUsageGuide.css'
import './whatsNew.css'
import { isApp, serverUrl } from './platform.ts'
import { DOWNLOADS } from './AppPromo'

// Bump when there is a new announcement; each visitor sees each version once.
// The web shows it once more for the Mac app fix; the app only has the December news.
export const WHATS_NEW_VERSION = isApp() ? '2026-12-25-easy-looks-raw' : '2026-12-26-mac-app'
export const WHATS_NEW_STORAGE_KEY = 'film-lab-whats-new'

function alreadySeen() {
  try { return window.localStorage.getItem(WHATS_NEW_STORAGE_KEY) === WHATS_NEW_VERSION || window.localStorage.getItem(WHATS_NEW_STORAGE_KEY) === 'skip' } catch { return true }
}

/** One-time "what's new" layer with a short screen recording (first visit only). */
export function WhatsNew({ locale, ready, t }: { locale: Locale; ready: boolean; t: Translate }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  // The recording is several MB: load it only while the layer is on screen.
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!ready || alreadySeen() || !dialog.current || dialog.current.open) return
    dialog.current.showModal()
    setOpen(true)
  }, [ready])
  function remember() { try { window.localStorage.setItem(WHATS_NEW_STORAGE_KEY, WHATS_NEW_VERSION) } catch { /* Show again next time in privacy modes. */ } }
  return createPortal(<dialog ref={dialog} className="usage-dialog whats-new-dialog" aria-labelledby={titleId} onClose={() => { setOpen(false); remember() }} onClick={event => { if (event.target === event.currentTarget) dialog.current?.close() }}>
    <div className="usage-shell">
      <header className="usage-heading"><div><span className="eyebrow">{t("업데이트 · 2026년 12월")}</span><h2 id={titleId}>{t("새로워진 점")}</h2></div><button className="usage-close" type="button" aria-label={t("업데이트 안내 닫기")} onClick={() => dialog.current?.close()}><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header>
      <div className="usage-content">
        {!isApp() && <div className="whats-new-notice"><strong>{t("맥 앱이 켜지지 않으면 새로 받아주세요")}</strong><p>{t("macOS 13처럼 이전 버전의 macOS에서 앱이 바로 꺼지던 문제를 1.3.1에서 고쳤어요. 켜지지 않는 앱은 자동으로 업데이트되지 않으니, 새로 받아 다시 설치해 주세요.")}</p><a href={DOWNLOADS.mac} rel="noreferrer">{t("맥 앱 받기")}</a></div>}
        {open && <video key={locale} className="whats-new-video" src={serverUrl(`/whats-new/2026-12-25-${locale}.mp4`)} poster={serverUrl(`/whats-new/2026-12-25-${locale}.jpg`)} width="960" height="800" autoPlay muted loop playsInline preload="metadata" aria-label={t("쉬운 모드와 sosang 색감, RAW 현상을 보여 주는 짧은 영상")}/>}
        <ul className="whats-new-list">
          <li><strong>{t("쉬운 모드로 색 고르기")}</strong><p>{t("무엇을 찍는지, 어떤 카메라를 좋아하는지 고르면 어울리는 색을 보여 줘요.")}</p></li>
          <li><strong>{t("sosang 색감 9가지")}</strong><p>{t("웨딩, 복숭아 소다처럼 밝고 부드러운 색이에요.")}</p></li>
          <li><strong>{t("앱에서 RAW 현상")}</strong><p>{t("파나소닉 RAW와 DNG에 LUT를 입히고 노출과 색을 다듬어 저장해요.")}</p></li>
        </ul>
      </div>
      <footer className="usage-footer"><button type="button" onClick={() => dialog.current?.close()}>{t("확인")}</button></footer>
    </div>
  </dialog>, document.body)
}
