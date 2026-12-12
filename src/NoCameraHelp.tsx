import type { Translate } from './i18n'
import { isMobileApp, type CameraSeen } from './platform.ts'
import './noCameraHelp.css'

type Props = {
  t: Translate
  /** What the search saw instead of a LUMIX it could open; null from an older app core. */
  seen: CameraSeen | null
  /** English error message, for the small print. */
  detail: string
  busy: boolean
  onRetry: () => void
  /** Switch to registering through the camera's settings file on a card (desktop only). */
  onUseCard?: () => void
}

/** Shown when no camera was found: what the app saw, what to check, and the card route. */
export function NoCameraHelp({ t, seen, detail, busy, onRetry, onUseCard }: Props) {
  const lead = seen === 'storage' ? t("카메라가 PC(Storage) 모드로 연결되어 있어 LUT를 넣을 수 없습니다. 카메라 메뉴에서 USB 모드를 PC(Tether)로 바꿔 주세요. L10·S9처럼 USB 모드에 LUMIX Lab이 있는 기종은 LUMIX Lab으로 바꾸세요.")
    : seen === 'other' ? t("LUMIX가 아닌 다른 기기만 보입니다. 아래를 확인해 주세요.")
    : seen === 'nothing' ? t("연결된 카메라가 보이지 않습니다. 아래를 확인해 주세요.")
    : t("카메라를 찾지 못했습니다. 아래를 확인해 주세요.")
  return <div className="no-camera-help" role="alert">
    <p className="no-camera-lead">{lead}</p>
    <ol>
      <li>{t("카메라 전원이 켜져 있나요?")}</li>
      <li>{t("USB 모드가 PC(Tether)인가요? L10·S9처럼 USB 모드에 LUMIX Lab이 있는 기종은 LUMIX Lab으로 설정하세요. PC(Storage)로는 넣을 수 없습니다.")}</li>
      <li>{t("데이터를 주고받는 케이블인가요? 충전 전용 케이블은 연결되지 않습니다. 허브 대신 컴퓨터에 바로 꽂아 보세요.")}</li>
      {!isMobileApp() && <li>{t("LUMIX Tether나 Lightroom처럼 카메라를 쓰는 다른 프로그램은 닫아 주세요.")}</li>}
    </ol>
    <div className="no-camera-actions">
      <button type="button" className="no-camera-retry" disabled={busy} onClick={onRetry}>{t("다시 찾기")}</button>
      {onUseCard && !isMobileApp() && <button type="button" className="no-camera-card" disabled={busy} onClick={onUseCard}>{t("SD 카드로 넣기")}</button>}
    </div>
    <small>{detail}</small>
  </div>
}
