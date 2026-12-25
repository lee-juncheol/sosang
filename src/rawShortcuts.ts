// The keys of the RAW tab, as in Lightroom Classic. The list is shown only on request (⌘/).
export const SHORTCUTS: readonly { title: string; keys: readonly (readonly [label: string, ...keys: string[]])[] }[] = [
  { title: '보기', keys: [
    ['한 장', 'D'], ['LUT 비교', 'N'], ['전/후', '\\'], ['전/후 나란히', 'Y'], ['전/후 위아래', 'alt+Y'], ['한 사진에 반씩', 'shift+Y'],
    ['확대', 'Z'], ['전체 화면', 'F'], ['양옆 패널 숨기기', 'Tab'], ['모든 패널 숨기기', 'shift+Tab'], ['단축키', 'mod+/'] ] },
  { title: '조정', keys: [
    ['자르기·수평', 'R'], ['자르기 초기화', 'mod+alt+R'], ['게이지 고르기', ',', '.'], ['값 바꾸기', '-', '='], ['고른 값 초기화', ';'],
    ['초기화', 'mod+shift+R'], ['실행 취소', 'mod+Z'], ['다시 실행', 'mod+shift+Z'] ] },
  { title: '설정 옮기기', keys: [
    ['복사', 'mod+C'], ['항목 골라 복사', 'mod+shift+C'], ['붙여넣기', 'mod+V'], ['이전 설정', 'mod+alt+V'],
    ['동기화…', 'mod+shift+S'], ['바로 동기화', 'mod+alt+S'], ['프리셋 저장', 'mod+shift+N'], ['자동 동기화', 'mod+shift+alt+A'] ] },
  { title: '사진', keys: [
    ['이전·다음 사진', '←', '→'], ['전체 선택', 'mod+A'], ['지금 사진만 선택', 'mod+shift+D'], ['별점', '0–5'], ['별점 주고 다음', 'shift+1–5'],
    ['채택', 'P'], ['제외', 'X'], ['표시 지우기', 'U'], ['가져오기', 'mod+shift+I'], ['내보내기…', 'mod+shift+E'], ['지난 설정으로 내보내기', 'mod+shift+alt+E'] ] },
]

/** "mod+shift+E" as the system writes it: ⇧⌘E or Ctrl+Shift+E. */
export function keyLabel(keys: string, mac: boolean): string {
  const parts = keys.split('+')
  if (!mac) return parts.map(p => ({ mod: 'Ctrl', shift: 'Shift', alt: 'Alt' })[p] ?? p).join('+')
  const last = parts.pop()!
  return [['alt', '⌥'], ['shift', '⇧'], ['mod', '⌘']].map(([name, sign]) => parts.includes(name) ? sign : '').join('') + last
}
