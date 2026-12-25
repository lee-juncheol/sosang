import { useEffect, useState } from 'react'
import type { Translate } from './i18n'
import type { Catalog, Stock } from './types'
import { EASY_GROUPS } from './easyCuration'
import type { useFavorites } from './favorites'
import type { CompareLook } from './RawCompare'
import { MY_PRESET, type UserPreset } from './rawStore.ts'

const OPEN_KEY = 'sosang-raw-presets-open'

export const lookLabel = ({ set, stock }: CompareLook) => set === 'film' ? stock.name : `${set === 'fuji' ? 'FUJIFILM' : set[0].toUpperCase() + set.slice(1)} · ${stock.name}`

/** Every look in the studio: films, then the maker colour sets. */
export function allLooks(catalog: Catalog | null): CompareLook[] {
  if (!catalog) return []
  const sets: [string, Stock[]][] = [['film', catalog.films], ...([['fuji', catalog.suppliedFuji], ['nikon', catalog.nikonRecipes], ['sony', catalog.sonyLooks], ['ricoh', catalog.ricohLooks], ['leica', catalog.leicaLooks]] as const).map(([id, set]): [string, Stock[]] => [id, set?.looks.map(l => l.stock) || []])]
  return sets.flatMap(([set, list]) => list.map(stock => ({ set, stock })))
}

/** The presets panel: folders that open, search, and a preview while the pointer rests on one. */
export function RawPresets({ t, looks, current, disabled, onPick, onHover, onListed, favorites, mine, isOn, onPickMine, onNew, onChange }: {
  t: Translate; looks: CompareLook[]; current: string | null; disabled: boolean
  onPick: (lookId: string | null) => void; onHover: (lookId: string | null) => void; onListed: (looks: CompareLook[]) => void; favorites: ReturnType<typeof useFavorites>
  mine: UserPreset[]; isOn: (preset: UserPreset) => boolean; onPickMine: (preset: UserPreset) => void; onNew: () => void; onChange: (preset: UserPreset) => void
}) {
  const [search, setSearch] = useState('')
  // The first visit starts with what is photographed; later ones where the panel was left.
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(OPEN_KEY) ?? 'people' } catch { return 'people' } })
  // Every typed word must appear, in any order.
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const found = words.length ? looks.filter(({ set, stock }) => words.every(word => `${set} ${stock.brand} ${stock.name}`.toLowerCase().includes(word))) : null
  const foundMine = words.length ? mine.filter(p => words.every(word => p.name.toLowerCase().includes(word))) : mine
  const byId = new Map(looks.map(l => [l.stock.id, l]))
  const folders: { id: string; label: string; list: CompareLook[] }[] = [
    { id: 'favorites', label: t('즐겨찾기'), list: looks.filter(l => favorites.ids.has(l.stock.id)) },
    ...EASY_GROUPS.filter(g => g.kind === 'situation').map(g => ({ id: g.id, label: t(g.label), list: g.looks.flatMap(l => byId.get(l.id) ?? []) })),
    ...([['film', t('필름')], ['fuji', 'FUJIFILM'], ['nikon', 'Nikon'], ['sony', 'Sony'], ['ricoh', 'RICOH'], ['leica', 'Leica']] as const).map(([id, label]) => ({ id, label, list: looks.filter(l => l.set === id) })),
  ]
  function toggle(folder: { id: string; list: CompareLook[] }) {
    const next = open === folder.id ? '' : folder.id
    setOpen(next)
    try { localStorage.setItem(OPEN_KEY, next) } catch { /* Kept for this visit only. */ }
    onListed(next && folder.list.length ? folder.list : looks)
  }
  // The comparison starts with the folder that is open, as after a click on it.
  useEffect(() => { const list = folders.find(f => f.id === open)?.list; if (list?.length) onListed(list) }, [looks])
  const item = (look: CompareLook) => <li key={look.stock.id} data-look={look.stock.id} className={look.stock.id === current ? 'active' : ''} onPointerEnter={() => onHover(look.stock.id)}>
    <button type="button" disabled={disabled} aria-pressed={look.stock.id === current} onClick={() => onPick(look.stock.id)}>{look.stock.name}</button>
    <button type="button" className="raw-star" aria-pressed={favorites.ids.has(look.stock.id)} aria-label={t('즐겨찾기')} onClick={() => favorites.toggle(look.stock.id)}>{favorites.ids.has(look.stock.id) ? '★' : '☆'}</button>
  </li>
  const own = (preset: UserPreset) => <li key={preset.id} data-preset={preset.id} className={isOn(preset) ? 'active' : ''} onPointerEnter={() => { if (!disabled) onHover(MY_PRESET + preset.id) }}>
    <button type="button" disabled={disabled} aria-pressed={isOn(preset)} title={preset.name} onClick={() => onPickMine(preset)}>{preset.name}</button>
    <button type="button" className="raw-star" aria-label={t('‘{0}’ 고치기', [preset.name])} title={t('이름·설정 고치기')} onClick={() => onChange(preset)}>⋯</button>
  </li>

  return <div className="courier-card raw-presets">
    <div className="courier-card-head"><h2>{t('프리셋')}</h2><button type="button" className="raw-link raw-new-preset" disabled={disabled} onClick={onNew}>{t('＋ 저장')}</button><button type="button" className="raw-link" disabled={!current} onClick={() => onPick(null)}>{t('LUT 끄기')}</button></div>
    <input type="search" value={search} onChange={e => { setSearch(e.target.value); const w = e.target.value.toLowerCase().split(/\s+/).filter(Boolean); onListed(w.length ? looks.filter(({ set, stock }) => w.every(word => `${set} ${stock.brand} ${stock.name}`.toLowerCase().includes(word))) : looks) }} placeholder={t('이름으로 찾기')}/>
    <div className="raw-preset-scroll" onPointerLeave={() => onHover(null)}>
      {found ? <ul>{foundMine.map(own)}{found.map(item)}{!found.length && !foundMine.length && <li className="courier-empty">{t('맞는 LUT가 없어요')}</li>}</ul>
        : <><section>
          <button type="button" className="raw-folder" aria-expanded={open === 'mine'} onClick={() => toggle({ id: 'mine', list: [] })}><i aria-hidden="true">{open === 'mine' ? '▾' : '▸'}</i>{t('내 프리셋')}<small>{mine.length}</small></button>
          {open === 'mine' && <ul>{mine.map(own)}{!mine.length && <li><button type="button" disabled={disabled} onClick={onNew}>{t('지금 설정을 프리셋으로 저장')}</button></li>}</ul>}
        </section>{folders.map(folder => <section key={folder.id}>
          <button type="button" className="raw-folder" aria-expanded={open === folder.id} onClick={() => toggle(folder)}><i aria-hidden="true">{open === folder.id ? '▾' : '▸'}</i>{folder.label}<small>{folder.list.length}</small></button>
          {open === folder.id && <ul>{folder.list.map(item)}</ul>}
        </section>)}</>}
    </div>
  </div>
}
