/** Same value as `level_zoom` in crates/photo-courier: the enlargement that hides the corners a
 *  level rotation would expose. */
export function levelZoom(width: number, height: number, degrees: number): number {
  const angle = Math.max(-15, Math.min(15, degrees)) * Math.PI / 180
  return Math.abs(Math.cos(angle)) + Math.abs(Math.sin(angle)) * Math.max(width / height, height / width)
}
