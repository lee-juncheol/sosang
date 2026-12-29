import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Locale, Translate } from './i18n'
import { isApp } from './platform.ts'
import { PatchNotesButton, patchNotesUnread } from './PatchNotesDialog'
import { useSegmentPill } from './segmentPill'

/** Topbar "⋯": update history, language, contact, introduction and credits. */
export function MoreMenu({ locale, setLocale, t, contactIcon, aboutIcon, onContact, onAbout }: {
  locale: Locale; setLocale: (next: Locale) => void; t: Translate; contactIcon: ReactNode; aboutIcon: ReactNode; onContact: () => void; onAbout: () => void
}) {
  const [open, setOpen] = useState(false)
  const [unread, setUnread] = useState(patchNotesUnread)
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const languages = useSegmentPill<HTMLDivElement>(`${locale}|${open}`)
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus() } }
    window.addEventListener('pointerdown', outside); window.addEventListener('keydown', key)
    return () => { window.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', key) }
  }, [open])
  // Focus goes back to ⋯ before a dialog opens, so closing that dialog returns here.
  const leave = () => { button.current?.focus(); setOpen(false) }
  return <div className="more" ref={box} onBlur={e => { if (open && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false) }}>
    <button ref={button} type="button" className="more-button" aria-expanded={open} aria-label={unread ? t("더보기 (새 소식 있음)") : t("더보기")} onClick={() => setOpen(!open)}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>
      {unread && <i className="more-dot" aria-hidden="true"/>}
    </button>
    <div className="more-menu" hidden={!open}>
      <div onClickCapture={leave}><PatchNotesButton locale={locale} t={t} near={open} onRead={() => setUnread(false)}/></div>
      <div className="more-language"><span>{t("언어")}</span><div ref={languages} className="locale-switch segmented" role="group" aria-label={t("언어 선택")}><button type="button" aria-label={t("한국어로 전환")} aria-pressed={locale === 'ko'} className={locale === 'ko' ? 'active' : ''} onClick={() => setLocale('ko')}>KO</button><button type="button" aria-label={t("영어로 전환")} aria-pressed={locale === 'en'} className={locale === 'en' ? 'active' : ''} onClick={() => setLocale('en')}>EN</button></div></div>
      <button type="button" className="about-button" onClick={() => { leave(); onContact() }}>{contactIcon}<span>{t("문의")}</span></button>
      {/* The introduction page (scripts/intro-pages.mjs) opens in its own tab, so an uploaded photo stays here. The desktop app keeps one entry: its dialog also holds the update check. */}
      {isApp() ? <button type="button" className="about-button" onClick={() => { leave(); onAbout() }}>{aboutIcon}<span>{t("sosang 소개")}</span></button> : <>
        <a className="about-button" href={`/${locale}/`} target="_blank" rel="noopener" onClick={leave}>{aboutIcon}<span>{t("sosang 소개")}</span></a>
        <button type="button" className="about-button" onClick={() => { leave(); onAbout() }}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 3H6v18h12V7l-4-4Zm0 0v4h4M9 12h6M9 16h6"/></svg><span>{t("출처/라이선스")}</span></button>
      </>}
    </div>
  </div>
}
