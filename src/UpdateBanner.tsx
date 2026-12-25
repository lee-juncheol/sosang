import { useEffect, useState } from 'react'
import type { Translate } from './i18n'
import { appCheckUpdate, appInstallUpdate, installedAppVersion, CameraError, isApp, type AppUpdate, type AppUpdateProgress } from './platform.ts'
import './updateBanner.css'

const CHECK_DELAY_MS = 3000
/** Fired by UpdateCheck when a manual check finds a newer version, so the banner shows again. */
const FOUND_EVENT = 'sosang:update-found'
const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1)

/** Desktop app only: checks once after start-up and offers a newer version. Nothing is shown
 *  when the app is up to date or the server can't be reached. */
export function UpdateBanner({ t }: { t: Translate }) {
  const [update, setUpdate] = useState<AppUpdate | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [progress, setProgress] = useState<AppUpdateProgress | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!isApp()) return
    const timer = window.setTimeout(() => { appCheckUpdate().then(setUpdate).catch(() => {}) }, CHECK_DELAY_MS)
    const found = (e: Event) => { setUpdate((e as CustomEvent<AppUpdate>).detail); setDismissed(false) }
    window.addEventListener(FOUND_EVENT, found)
    return () => { window.clearTimeout(timer); window.removeEventListener(FOUND_EVENT, found) }
  }, [])

  if (!update || dismissed) return null

  async function install() {
    setInstalling(true); setError(''); setProgress(null)
    try {
      await appInstallUpdate(setProgress)
    } catch (e) {
      const code = e instanceof CameraError ? e.code : ''
      setError(code === 'busy' ? t("카메라 작업이 끝난 뒤 다시 시도해 주세요.") : t("업데이트를 설치하지 못했습니다. 잠시 뒤 다시 시도해 주세요."))
      setInstalling(false)
    }
  }

  const status = !installing ? ''
    : progress?.total ? t("내려받는 중… {0} / {1} MB", [mb(progress.downloaded), mb(progress.total)])
    : progress ? t("내려받는 중… {0} MB", [mb(progress.downloaded)])
    : t("업데이트를 준비하는 중…")

  if (update.requiresOs) return <div className="update-banner" role="region" aria-label={t("앱 업데이트")}>
    <p>
      <b>{t("새 버전 {0}은 macOS {1} 이상에서 쓸 수 있어요.", [update.version, update.requiresOs])}</b>{' '}
      <span>{t("시스템 설정 → 일반 → 소프트웨어 업데이트에서 macOS를 올린 뒤 설치해 주세요. 지금 버전은 그대로 쓸 수 있어요.")}</span>
    </p>
    <span className="update-banner-actions"><button type="button" onClick={() => setDismissed(true)}>{t("닫기")}</button></span>
  </div>

  return <div className="update-banner" role="region" aria-label={t("앱 업데이트")}>
    <p>
      <b>{t("새 버전 {0}이 나왔습니다.", [update.version])}</b>{' '}
      <span>{t("지금 버전은 {0}입니다. 설치하면 앱이 다시 시작됩니다.", [update.currentVersion])}</span>
    </p>
    <span className="update-banner-status" role="status" aria-live="polite">{error || status}</span>
    <span className="update-banner-actions">
      <button type="button" className="primary" disabled={installing} onClick={() => void install()}>{installing ? t("설치 중…") : t("업데이트하고 다시 시작")}</button>
      <button type="button" disabled={installing} onClick={() => setDismissed(true)}>{t("나중에")}</button>
    </span>
  </div>
}

/** "Check for updates" button for the about dialog (desktop app only). A newer version
 *  reopens the banner at the top, where it is installed; onFound closes the dialog, which
 *  would otherwise cover the banner. */
export function UpdateCheck({ t, onFound }: { t: Translate; onFound: () => void }) {
  const [state, setState] = useState<'idle' | 'checking' | 'latest' | 'found' | 'error'>('idle')
  const [version, setVersion] = useState('')
  const [needs, setNeeds] = useState<string | null>(null)
  async function check() {
    setState('checking')
    try {
      const update = await appCheckUpdate()
      if (update) { setVersion(update.version); setNeeds(update.requiresOs); setState('found'); window.dispatchEvent(new CustomEvent(FOUND_EVENT, { detail: update })); onFound() }
      else { setVersion(await installedAppVersion()); setState('latest') }
    } catch { setState('error') }
  }
  const status = state === 'latest' ? t("최신 버전이에요 ({0}).", [version])
    : state === 'found' ? (needs ? t("새 버전 {0}은 macOS {1} 이상에서 쓸 수 있어요.", [version, needs]) : t("새 버전 {0}이 있어요. 화면 위 알림에서 설치하세요.", [version]))
    : state === 'error' ? t("업데이트 서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.") : ''
  return <div className="update-check">
    <button type="button" disabled={state === 'checking'} onClick={() => void check()}>{state === 'checking' ? t("확인 중…") : t("업데이트 확인")}</button>
    <span role="status" aria-live="polite">{status}</span>
  </div>
}
