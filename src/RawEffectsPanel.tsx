import type { Translate } from './i18n'
import { RawGauge } from './RawGauge'
import { RawSection } from './RawSection'
import { EFFECT_GROUPS, NO_EFFECTS, type EffectKey, type Effects } from './rawEffects.ts'

/** One effect: its amount and, with `fine`, a fold with its other settings. */
export function EffectGauges({ t, group, values, fine, disabled, onValue }: { t: Translate; group: (typeof EFFECT_GROUPS)[number]; values: Partial<Effects>; fine: boolean; disabled: boolean; onValue: (key: EffectKey, value: number, settled: boolean) => void }) {
  const gauge = (key: EffectKey, label: string) => <RawGauge key={key} label={t(label)} min={0} neutral={NO_EFFECTS[key]} disabled={disabled} value={values[key] ?? NO_EFFECTS[key]} onChange={(value, settled) => onValue(key, value, settled)}/>
  return <div className="raw-effect">
    {gauge(group.key, group.label)}
    {fine && <details><summary>{t('세부 조절')}</summary>{group.sliders.map(slider => gauge(slider.key, slider.label))}</details>}
  </div>
}

/** Film effects: one amount gauge each; the full mode opens into the other settings. */
export function RawEffectsPanel({ t, effects, expert, disabled, onChange, children }: { children?: React.ReactNode; t: Translate; effects: Effects; expert: boolean; disabled: boolean; onChange: (next: Effects, tag: string) => void }) {
  return <div className="raw-sections raw-effects"><RawSection id="effects" title={t('필름 효과')}>
    {children}
    {EFFECT_GROUPS.map(group => <EffectGauges key={group.key} t={t} group={group} values={effects} fine={expert} disabled={disabled} onValue={(key, value, settled) => onChange({ ...effects, [key]: value }, settled ? '' : key)}/>)}
  </RawSection></div>
}
