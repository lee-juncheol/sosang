import { useEffect, useState } from 'react'

const PHONE = 650

/** True up to the given width; the default is the phone width used by style.css. */
export function usePhoneLayout(width = PHONE): boolean {
  const query = `(max-width: ${width}px)`
  const [phone, setPhone] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const sync = () => setPhone(media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [query])
  return phone
}
