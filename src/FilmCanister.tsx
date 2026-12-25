import type { CSSProperties } from 'react'
import type { Stock } from './types'
import './filmCanister.css'

// Restore the original Film Lab cartridge illustration from commit 07a55ba.
// These are decorative marks; the adjacent film name supplies the accessible label.
const stockColor = (stock: Stock) => stock.brand === 'Fujifilm'
  ? '#7cb79e'
  : stock.brand === 'Konica' ? '#8fb0d6'
  : stock.brand === 'AgfaPhoto' ? '#d98f86'
  : stock.id.includes('vision') || stock.id.includes('verita')
    ? '#a5a3c5'
    : stock.id.includes('gold') || stock.id.includes('ektar') ? '#dda363' : '#cfb88c'

export function FilmCanister({ stock }: { stock: Stock }) {
  // Maker colours (camera looks) get an SD card with the maker's colours and name: it is a file
  // that goes into the camera. Film emulations keep the film cartridge below.
  if (stock.type === 'official' || stock.type === 'supplied') {
    const maker = stock.brand === 'sosang' ? 'sosang' : stock.brand === 'Nikon' ? 'nikon' : stock.brand === 'Sony' ? 'sony' : stock.brand === 'Ricoh' ? 'ricoh' : stock.brand === 'Leica' ? 'leica' : 'fuji'
    const word = maker === 'sosang' ? 'sosang.' : maker === 'nikon' ? 'Nikon' : maker === 'sony' ? 'SONY' : maker === 'ricoh' ? 'RICOH' : maker === 'leica' ? 'Leica' : 'FUJIFILM'
    return <span className={`maker-card maker-${maker}`} aria-hidden="true"><span className="maker-label">{word}</span><b>STD</b></span>
  }

  const iso = stock.name.match(/(?:^|[^0-9])(\d{2,3})(?:D|T|F|H)?\b/)?.[1] || '35'
  return <span className="film-canister" aria-hidden="true" style={{ '--stock-color': stockColor(stock) } as CSSProperties}>
    <span className="film-canister-cap"/>
    <span className="film-canister-body"><span>{stock.brand.charAt(0).toUpperCase()}</span><b>{iso}</b><i/></span>
  </span>
}
