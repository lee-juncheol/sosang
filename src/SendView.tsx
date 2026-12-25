import { useState } from 'react'
import type { Locale, Translate } from './i18n'
import type { Catalog } from './types'
import { PhotoCourier } from './PhotoCourier'
import { RawStudio } from './RawStudio'
import type { LookFile } from './rawLooks.ts'
import './photoCourier.css'

export type SendTab = 'send' | 'raw'

/** The photo sending menu: sending and RAW developing as two tabs. A tab stays mounted once
 *  opened, also while another menu is in front (`shown` false), so its folders, queue and a
 *  running save survive; only the visible one takes keys. */
export function SendView({ shown, tab, onTab, locale, t, catalog, lookFile }: { shown: boolean; tab: SendTab; onTab: (tab: SendTab) => void; locale: Locale; t: Translate; catalog: Catalog | null; lookFile: LookFile }) {
  const [opened, setOpened] = useState<ReadonlySet<SendTab>>(() => new Set([tab]))
  if (!opened.has(tab)) setOpened(new Set([...opened, tab]))
  return <div className="send-view">
    <div className="send-tabs" role="tablist" aria-label={t("사진 보내기")}>
      {([['send', '사진 보내기'], ['raw', 'RAW 현상']] as const).map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => onTab(id)}>{t(label)}</button>)}
    </div>
    {opened.has('send') && <div className="send-pane" role="tabpanel" hidden={tab !== 'send'}><PhotoCourier locale={locale} t={t} active={shown && tab === 'send'}/></div>}
    {opened.has('raw') && <div className="send-pane" role="tabpanel" hidden={tab !== 'raw'}><RawStudio t={t} catalog={catalog} lookFile={lookFile} active={shown && tab === 'raw'} onTab={onTab}/></div>}
  </div>
}
