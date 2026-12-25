import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Locale, Translate } from './i18n'
import './lutUsageGuide.css'
import './whatsNew.css'
import { serverUrl } from './platform.ts'

// Bump when there is a new announcement; each visitor sees each version once.
export const WHATS_NEW_VERSION = '2026-12-recipes-ricoh-sony'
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
        {open && <video key={locale} className="whats-new-video" src={serverUrl(`/whats-new/2026-12-${locale}.mp4`)} poster={serverUrl(`/whats-new/2026-12-${locale}.jpg`)} width="960" height="800" autoPlay muted loop playsInline preload="metadata" aria-label={t("후지 레시피 링크 적용과 리코·소니 색감을 보여 주는 짧은 영상")}/>}
        <ul className="whats-new-list">
          <li><strong>{t("후지 필름 레시피를 바로 적용")}</strong><p>{t("후지 레시피에서 ‘레시피 가져오기’를 누르고 FUJISTYLE 레시피 링크를 붙여 넣으면, 필름 시뮬레이션부터 화이트밸런스까지 설정을 읽어 바로 적용해요. Fuji X Weekly 같은 레시피 설정 글을 그대로 붙여 넣어도 돼요. 마음에 드는 레시피는 LUMIX Standard용 LUT로 받아 카메라에 바로 넣을 수 있어요.")}</p></li>
          <li><strong>{t("리코 GR 색감")}</strong><p>{t("스튜디오의 ‘디지털 색감 → Ricoh’에 GR의 이미지 컨트롤 6가지가 생겼어요. Vivid, Positive Film, Negative Film, Cinema Yellow, Cinema Green, Cross Processing을 LUMIX에서 그대로 즐겨 보세요.")}</p></li>
          <li><strong>{t("소니 색감")}</strong><p>{t("‘디지털 색감 → Sony’에서 소니 알파의 크리에이티브 룩 9가지(PT, NT, VV, VV2, FL, FL2, FL3, IN, SH)를 고를 수 있어요. 모든 LUMIX 기종용 Standard LUT로 받을 수 있어요.")}</p></li>
        </ul>
      </div>
      <footer className="usage-footer"><button type="button" onClick={() => dialog.current?.close()}>{t("확인")}</button></footer>
    </div>
  </dialog>, document.body)
}
