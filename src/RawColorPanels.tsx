import { useState } from 'react'
import type { Translate } from './i18n'
import { RawGauge } from './RawGauge'
import { RawSection } from './RawSection'
import { BANDS, PRIMARIES, ZONES, type Color, type Mix } from './rawColor.ts'

type Change = (next: Color, tag: string) => void

export function RawColorPanels({ t, color, disabled, onChange }: { t: Translate; color: Color; disabled: boolean; onChange: Change }) {
  const [mixing, setMixing] = useState<keyof Mix>('saturation')
  const [zone, setZone] = useState<typeof ZONES[number]['id']>('shadows')
  const wheel = { hue: 0, saturation: 0, luminance: 0, ...color.grading[zone] }
  const grade = (key: 'hue' | 'saturation' | 'luminance', value: number, settled: boolean) => onChange({ ...color, grading: { ...color.grading, [zone]: { ...wheel, [key]: value } } }, settled ? '' : `grade:${zone}:${key}`)

  return <>
    <RawSection t={t} id="mixer" title={t('색상 혼합')}>
      <div className="courier-segmented" role="group" aria-label={t('색상 혼합')}>{([['hue', '색상'], ['saturation', '채도'], ['luminance', '밝기']] as const).map(([id, label]) => <button key={id} type="button" className={mixing === id ? 'active' : ''} onClick={() => setMixing(id)}>{t(label)}</button>)}</div>
      {BANDS.map(band => <RawGauge key={band.id} label={t(band.label)} dot={`hsl(${band.hue} 80% 55%)`} disabled={disabled} value={color.mixer[band.id]?.[mixing] ?? 0}
        onChange={(value, settled) => onChange({ ...color, mixer: { ...color.mixer, [band.id]: { ...color.mixer[band.id], [mixing]: value } } }, settled ? '' : `mix:${band.id}:${mixing}`)}/>)}
    </RawSection>
    <RawSection t={t} id="grading" title={t('컬러 그레이딩')}>
      <div className="courier-segmented" role="group" aria-label={t('컬러 그레이딩')}>{ZONES.map(z => <button key={z.id} type="button" className={zone === z.id ? 'active' : ''} onClick={() => setZone(z.id)}>{t(z.label)}{color.grading[z.id]?.saturation || color.grading[z.id]?.luminance ? ' •' : ''}</button>)}</div>
      <RawGauge label={t('색상')} dot={`hsl(${wheel.hue} 80% 55%)`} min={0} max={359} disabled={disabled} value={wheel.hue} onChange={(v, settled) => grade('hue', v, settled)}/>
      <RawGauge label={t('채도')} min={0} disabled={disabled} value={wheel.saturation} onChange={(v, settled) => grade('saturation', v, settled)}/>
      <RawGauge label={t('밝기')} disabled={disabled} value={wheel.luminance} onChange={(v, settled) => grade('luminance', v, settled)}/>
      <RawGauge label={t('균형')} disabled={disabled} value={color.grading.balance ?? 0} onChange={(balance, settled) => onChange({ ...color, grading: { ...color.grading, balance } }, settled ? '' : 'grade:balance')}/>
    </RawSection>
    <RawSection t={t} id="calibration" title={t('보정')}>
      <RawGauge label={t('그림자 색조')} disabled={disabled} value={color.calibration.shadowTint ?? 0} onChange={(shadowTint, settled) => onChange({ ...color, calibration: { ...color.calibration, shadowTint } }, settled ? '' : 'cal:tint')}/>
      {PRIMARIES.map(primary => <fieldset key={primary.id}><legend onDoubleClick={() => { if (!disabled) onChange({ ...color, calibration: { ...color.calibration, [primary.id]: undefined } }, '') }}>{t(primary.label)}</legend>
        {(['hue', 'saturation'] as const).map(key => <RawGauge key={key} label={t(key === 'hue' ? '색상' : '채도')} disabled={disabled} value={color.calibration[primary.id]?.[key] ?? 0}
          onChange={(value, settled) => onChange({ ...color, calibration: { ...color.calibration, [primary.id]: { ...color.calibration[primary.id], [key]: value } } }, settled ? '' : `cal:${primary.id}:${key}`)}/>)}
      </fieldset>)}
    </RawSection>
  </>
}
