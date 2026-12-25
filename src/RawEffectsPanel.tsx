import type { Translate } from './i18n'
import { RawGauge } from './RawGauge'
import { RawSection } from './RawSection'
import { EFFECT_GROUPS, NO_EFFECTS, type EffectKey, type Effects } from './rawEffects.ts'

/** Film effects: one amount gauge each; the full mode opens into the other settings. */
export function RawEffectsPanel({ t, effects, expert, disabled, onChange, children }: { children?: React.ReactNode; t: Translate; effects: Effects; expert: boolean; disabled: boolean; onChange: (next: Effects, tag: string) => void }) {
  const gauge = (key: EffectKey, label: string) => <RawGauge key={key} label={t(label)} min={0} neutral={NO_EFFECTS[key]} disabled={disabled} value={effects[key]} onChange={(value, settled) => onChange({ ...effects, [key]: value }, settled ? '' : key)}/>
  return <div className="raw-sections raw-effects"><RawSection t={t} id="effects" title={t('필름 효과')}>
    {children}
    {EFFECT_GROUPS.map(group => <div key={group.key} className="raw-effect">
      {gauge(group.key, group.label)}
      {expert && <details><summary>{t('세부 조절')}</summary>{group.sliders.map(slider => gauge(slider.key, slider.label))}</details>}
    </div>)}
  </RawSection></div>
}
