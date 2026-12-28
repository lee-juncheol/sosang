// What the right-click menus of the RAW tab do to the settings.
import { NO_COLOR } from './rawColor.ts'
import { NO_CURVE } from './rawCurve.ts'
import type { DevelopKey } from './rawDevelop.ts'
import { NO_EFFECTS } from './rawEffects.ts'
import { SIMPLE, type Edit } from './rawOutput.ts'

const BASIC: readonly DevelopKey[] = ['temperature', 'tint', 'exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'texture', 'clarity', 'dehaze', 'vibrance', 'saturation']

/** The settings of one panel back at their start. The simple mode leaves alone what it does
 *  not show. The LUT stays: it is chosen on the left, not in the panel. */
export function sectionReset(id: string, edit: Edit, expert: boolean): Partial<Edit> {
  const zero = (keys: readonly DevelopKey[]) => ({ develop: { ...edit.develop, ...Object.fromEntries(keys.map(key => [key, 0])) } })
  switch (id) {
    case 'effects': return { effects: NO_EFFECTS, strength: 100, paper: null }
    case 'basic': return { ...zero(BASIC.filter(key => expert || SIMPLE.includes(key))), dynamic: true }
    case 'curve': return { curve: NO_CURVE }
    case 'mixer': case 'grading': case 'calibration': return { color: { ...edit.color, [id]: NO_COLOR[id] } }
    case 'detail': return zero(expert ? ['sharpen', 'noise', 'colorNoise', 'denoise'] : ['denoise'])
    case 'lens': return { lens: true }
    default: return {}
  }
}

/** The photos a right-click is about: the chosen ones when it lands on one of them, else that photo alone. */
export const menuPick = (selected: ReadonlySet<string>, path: string): ReadonlySet<string> => selected.has(path) ? selected : new Set([path])
