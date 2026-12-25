import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Locale, Translate } from './i18n'
import './lutUsageGuide.css'
import { serverUrl } from './platform.ts'

const manuals = {
  ko: 'https://eww.pavc.panasonic.co.jp/dscoi/DC-S1M2/html/DC-S1M2_DVQP3242_kor/',
  en: 'https://eww.pavc.panasonic.co.jp/dscoi/DC-S1M2/html/DC-S1M2_DVQP3227_eng/',
}

export function LutUsageGuide({ locale, t }: { locale: Locale; t: Translate }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const titleId = useId()
  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [open])
  const screens = [
    { number: '01', title: t("LUT 라이브러리 열기"), detail: t("MENU/SET → 사용자 → 이미지 품질 → LUT 라이브러리") },
    { number: '02', title: t("넣을 칸 고르기"), detail: t("빈 칸을 고르세요. 이미 있는 칸은 덮어써요.") },
    { number: '03', title: t("로드 선택"), detail: t("선택한 칸에서 로드를 실행하세요.") },
    { number: '04', title: t("카드 슬롯 선택"), detail: t("파일을 넣은 슬롯을 고르세요. 1은 CFexpress, 2는 SD예요.") },
    { number: '05', title: t("LUT 파일 확정"), detail: t("원하는 파일을 고르고 MENU/SET을 누르세요.") },
  ]
  return <>
    <button className="usage-button" type="button" aria-haspopup="dialog" onClick={() => { dialog.current?.showModal(); setOpen(true) }}>
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5c-3-2-6-2-9-1v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-3-1-6-1-9 1Zm0 0v15"/></svg>
      {t("사용법")}
    </button>
    {createPortal(<dialog ref={dialog} className="usage-dialog" aria-labelledby={titleId} onClose={() => setOpen(false)} onClick={event => { if (event.target === event.currentTarget) dialog.current?.close() }}>
      <div className="usage-shell">
        <header className="usage-heading"><div><span className="eyebrow">LUMIX S1II · DC-S1M2</span><h2 id={titleId}>{t("LUT 넣고 촬영하기")}</h2></div><button className="usage-close" type="button" aria-label={t("사용방법 닫기")} onClick={() => dialog.current?.close()}><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header>
        <div className="usage-content">
          <p className="usage-lead">{t("카드로 옮기고, 카메라에 넣고, 원하는 색으로 촬영하세요.")}</p>
          <section className="usage-section" aria-labelledby={`${titleId}-file`}><div className="usage-step-title"><span>1</span><h3 id={`${titleId}-file`}>{t("sosang에서 파일 준비")}</h3></div>
            <p>{t("‘받을 파일’에서 LUMIX S1II와 STD (.cube)를 골라 받으세요. ZIP을 받았다면 압축을 풀고 STD 파일을 쓰세요.")}</p>
            <p>{t("LUMIX Lab에서도 압축을 푼 .cube 파일을 고르세요. LUMIX Lab은 자기가 만든 ZIP만 열어요.")}</p>
            <div className="usage-file"><code>C200CA.cube</code><span>{t("카드 복사용 파일명 예시")}</span></div>
            <p>{t("파일 이름은 필름 이름 + 인화지 약자예요. C200CA는 C200 + Crystal Archive Type II (CA)예요.")}</p>
            <p>{t("V-Log 파일은 C200CAVLOG.cube처럼 끝에 VLOG가 붙어요. 기종이 달라도 파일 이름은 같으니 폴더를 나눠 보관하세요.")}</p>
            <div className="usage-recommendation"><strong>{t("SD 카드 파일 이름")}</strong><p>{t("긴 파일명은 exFAT 카드에서 사용하세요. FAT32 카드라면 확장자를 제외한 이름을 영문·숫자 8자 이내로 줄이고 .cube는 유지하세요.")}</p></div>
            <p>{t("카드를 컴퓨터에서 열면 바로 보이는 곳에 .cube 파일을 복사하세요. DCIM 같은 폴더 안에는 넣지 마세요.")}</p>
            <p className="usage-context">{t("후지 필름 시뮬레이션 9종도 STD 파일을 그대로 써요. V-Log 파일은 카메라를 V-Log로 두고 쓰세요.")}</p>
          </section>
          <section className="usage-section" aria-labelledby={`${titleId}-register`}><div className="usage-step-title"><span>2</span><h3 id={`${titleId}-register`}>{t("카메라에 LUT 넣기")}</h3></div>
            <p>{t("카드를 카메라에 넣은 뒤 아래 순서로 진행하세요.")}</p>
            <ol className="usage-screens">{screens.map(screen => <li key={screen.number}><figure><img src={serverUrl(`/manual/s1ii/${locale}-library-${screen.number}.png`)} alt={t("S1II 설명서 화면: {0}", [screen.title])} width="390" height="260" loading="lazy" decoding="async"/><figcaption><span>{screen.number}</span><div><h4>{screen.title}</h4><p>{screen.detail}</p></div></figcaption></figure></li>)}</ol>
            <a className="usage-source" href={`${manuals[locale]}0079.html`} target="_blank" rel="noreferrer">{t("이미지·절차 출처: Panasonic S1II 공식 설명서 ↗")}</a>
          </section>
          <section className="usage-section" aria-labelledby={`${titleId}-shoot`}><div className="usage-step-title"><span>3</span><h3 id={`${titleId}-shoot`}>{t("넣은 LUT로 촬영")}</h3></div>
            <p>{t("P/A/S/M 모드에서 사진 메뉴 → 이미지 품질 → 사진 스타일 → 실시간 LUT를 선택하세요.")}</p>
            <p>{t("LUT 항목에서 AF 모드 버튼을 누르고, 넣은 파일을 고른 뒤 MENU/SET을 누르세요.")}</p>
            <div className="usage-recommendation"><strong>{t("sosang 권장 설정")}</strong><p>{t("사진 스타일은 표준, LUT 불투명도는 100%로 두면 사이트에서 본 색과 같아요.")}</p></div>
            <p>{t("JPEG나 RAW+JPEG로 찍으세요. RAW에는 색이 남지 않아요.")}</p>
            <figure className="usage-realtime"><img src={serverUrl(`/manual/s1ii/${locale}-realtime-lut.png`)} width="394" height="264" alt={t("S1II 설명서의 Fn 실시간 LUT 선택 화면")} loading="lazy" decoding="async"/><figcaption>{t("Fn 버튼에 실시간 LUT를 지정하면 바로 고를 수 있어요.")} <a href={`${manuals[locale]}0078.html`} target="_blank" rel="noreferrer">{t("Fn 사용 안내 ↗")}</a></figcaption></figure>
            <a className="usage-source" href={`${manuals[locale]}0076.html`} target="_blank" rel="noreferrer">{t("사진 스타일·실시간 LUT 공식 안내 ↗")}</a>
          </section>
          <details className="usage-help"><summary>{t("파일이 목록에 보이지 않나요?")}</summary><p>{t("압축을 푼 .cube인지, 카드를 열면 바로 보이는 곳에 있는지, 이름이 영문·숫자인지 확인하세요. 이름은 FAT32 카드에서 8자, exFAT 카드에서 255자까지 돼요.")}</p></details>
          <p className="usage-attribution">{t("메뉴 이미지는 Panasonic 공식 설명서에서 가져왔습니다. 화면 저작권은 Panasonic에 있으며, 이 안내는 S1II 기준입니다.")}</p>
        </div>
        <footer className="usage-footer"><a href={`${manuals[locale]}0079.html`} target="_blank" rel="noreferrer">{t("공식 설명서 열기 ↗")}</a><button type="button" onClick={() => dialog.current?.close()}>{t("확인")}</button></footer>
      </div>
    </dialog>, document.body)}
  </>
}
