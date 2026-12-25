import type { Locale, Translate } from './i18n'
import { serverUrl } from './platform.ts'
import { OPEN_APP_PROMO } from './AppPromo'
import './appPage.css'

/** Website page for a menu that only works in the desktop app: one picture, one line, one button. */
export function AppPage({ page, locale, t }: { page: 'luts' | 'send'; locale: Locale; t: Translate }) {
  const luts = page === 'luts'
  return <section className="app-page">
    <img src={serverUrl(`/guides/${luts ? 'lut-manager' : 'photo-sending'}-${locale}.jpg`)} width="1280" height="832" alt={luts ? t("sosang 앱의 LUT 관리 화면") : t("sosang 앱의 사진 보내기 화면")}/>
    <div><h1>{luts ? t("LUT 관리") : t("사진 보내기")}</h1>
      <p>{luts ? t("카메라에 있는 LUT를 한눈에 보고 정리해요.") : t("SD 카드에서 사진을 골라 원하는 폴더로 보내요.")}</p>
      <button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_APP_PROMO))}>{t("앱 받기")}</button>
      <small>{t("Mac·Windows 무료")}</small></div>
  </section>
}
