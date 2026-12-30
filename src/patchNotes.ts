// User-facing update history shown in the topbar's "업데이트 내역" layer, newest first.
// Add a new entry at the top for each release; its id (unique, the date plus the app version when a
// day has two releases) marks it as unread until the visitor opens the layer. Put the same id in
// patchNotesLatest.ts: this file is loaded only when the menu opens.
import type { Locale } from './i18n'

export type PatchNote = {
  id: string
  date: string
  app?: string
  items: Record<Locale, readonly string[]>
}

export const PATCH_NOTES: readonly PatchNote[] = [
  { id: '2026-12-30-1.5.2', date: '2026-12-30', app: '1.5.2', items: {
    ko: ['[스튜디오]에서 사진을 확대한 채로 비교 막대를 끌 수 있어요.'],
    en: ['In [Studio], you can drag the compare line while zoomed in on the photo.'] } },
  { id: '2026-12-29-1.5.1', date: '2026-12-29', app: '1.5.1', items: {
    ko: ['백업 되돌리기가 끝난 뒤 확인하는 방법을 다듬었어요.'],
    en: ['The check that runs after restoring a backup has been refined.'] } },
  { id: '2026-12-29-1.5.0', date: '2026-12-29', app: '1.5.0', items: {
    ko: ['[RAW 현상]이 카메라의 i.Dynamic 설정을 따라 어두운 곳을 밝혀요. [기본]의 i.Dynamic 스위치로 켜고 꺼요.',
      '카메라에서 LUT를 쓴 RAW는 처음 고른 LUT가 카메라와 같은 강도로 시작해요.',
      '[RAW 현상]의 프리셋에 sosang 색감 9가지가 들어갔어요. 한국어와 영어 이름으로 찾을 수 있어요.',
      'RAW를 이미 가져왔어도, 옆에 빠진 JPG나 XMP를 다시 가져와 채울 수 있어요.',
      'LUMIX G9II를 USB로 연결하면 SD 카드로 LUT를 넣는 화면으로 이어져요.'],
    en: ['The [RAW] tab follows the camera\'s i.Dynamic setting and lifts the shadows. Switch it on or off with i.Dynamic under [Basic].',
      'For a RAW photo taken with a LUT in the camera, the first LUT you pick starts at the same strength.',
      'The nine sosang looks are now among the presets of the [RAW] tab, and you can find them by their Korean or English names.',
      'If a RAW photo is already imported, importing again fills in a JPG or XMP that is missing beside it.',
      'Connecting a LUMIX G9II over USB now leads you to adding LUTs with the SD card.'] } },
  { id: '2026-12-27-1.4.1', date: '2026-12-27', app: '1.4.1', items: {
    ko: ['프레임을 넣어 저장한 사진의 긴 변이 고른 크기에 정확히 맞아요.',
      'LUMIX G9II를 USB로 연결했을 때 LUT 목록을 한 번 더 읽어 봐요. 읽히지 않으면 SD 카드로 넣는 방법을 알려 줘요.',
      '윈도우에서 SD 카드가 카드 이름과 드라이브 문자로 나와요.',
      '확장자만 HEIC인 JPG 사진도 JPG로 그대로 저장돼요.'],
    en: ['The long edge of a photo saved with a frame now matches the chosen size exactly.',
      'With a LUMIX G9II on USB, the app tries once more to read the LUT list. If it cannot, it points you to the SD card.',
      'On Windows, an SD card shows its name and drive letter.',
      'JPG photos that only carry a HEIC extension are saved as the JPG they are.'] } },
  { id: '2026-12-26-1.4.0', date: '2026-12-26', app: '1.4.0', items: {
    ko: ['[RAW 현상]의 가져오기에서 카드나 폴더의 사진을 날짜별로 보고 고를 수 있어요. 고른 사진은 날짜별 폴더로 복사해요.',
      '가져오면서 내 프리셋이나 즐겨찾는 LUT를 바로 입힐 수 있어요. 이미 가져온 사진은 다시 복사하지 않아요.',
      '[사진 보내기]에서도 사진 크기를 줄이고 프레임을 넣을 수 있어요.',
      '[사진 보내기]의 저장 형식을 원본 그대로, JPG, WebP 중에서 골라요. HEIF도 바로 WebP로 저장돼요.',
      'USB로 LUT를 넣거나 지운 뒤 카메라가 늦게 답하면 몇 번 더 확인해요.'],
    en: ['Import in the [RAW] tab shows the photos of a card or folder by day. The ones you pick are copied into folders by date.',
      'Apply your own preset or a favorite LUT as you import. Photos you already imported are not copied again.',
      'Resize photos and add a frame in [Send photos] too.',
      'Choose Original, JPG or WebP as the output format in [Send photos]. HEIF goes straight to WebP.',
      'When the camera answers late after adding or deleting LUTs over USB, the app checks a few more times.'] } },
  { id: '2026-12-26-1.3.1', date: '2026-12-26', app: '1.3.1', items: {
    ko: ['macOS 13처럼 이전 버전의 macOS에서 맥 앱이 바로 꺼지던 문제를 고쳤어요.',
      '맥 앱이 켜지지 않으면 자동으로 업데이트되지 않아요. sosang.app에서 새로 받아 다시 설치해 주세요.'],
    en: ['The Mac app no longer quits right away on earlier macOS versions such as macOS 13.',
      'A Mac app that does not open cannot update itself. Please download it again from sosang.app and reinstall it.'] } },
  { id: '2026-12-26-1.3.0', date: '2026-12-26', app: '1.3.0', items: {
    ko: ['[RAW 현상]에서 JPG, WebP, HEIF 사진도 열 수 있어요. 손대지 않은 사진은 원본 파일 그대로 내보내요.',
      '[RAW 현상]의 자르기에서 비율을 유지한 채 크기를 바꿀 수 있어요. 모서리나 변을 끌면 돼요.',
      '자를 때는 삼등분 선이, 수평을 맞출 때는 촘촘한 격자가 나와요.',
      '[전체 화면] 버튼으로 사진을 크게 볼 수 있어요.'],
    en: ['The [RAW] tab opens JPG, WebP and HEIF photos too. Photos you leave as they are export as the original file.',
      'Resize the crop in the [RAW] tab with its ratio kept: drag a corner or a side.',
      'Rule-of-thirds lines show while you crop, and a fine grid while you straighten.',
      'The [Full screen] button shows the photo as large as it goes.'] } },
  { id: '2026-12-25-1.2.1', date: '2026-12-25', app: '1.2.1', items: {
    ko: ['LUMIX S9를 USB로 연결하면 앱에서 LUT를 지우고 순서를 바꿀 수 있어요.',
      'LUMIX S9의 빈 칸에 LUT를 넣을 때 카메라가 저장하는 방식과 똑같이 저장해요.',
      'S9, S5II, G9II에 V-Log용 LUT를 넣으면 기종에 맞는 V-Log 포토 스타일로 저장돼요.'],
    en: ['Connect a LUMIX S9 over USB to delete and reorder its LUTs in the app.',
      'LUTs added to empty slots on a LUMIX S9 are now stored the same way the camera stores them.',
      'V-Log LUTs added to an S9, S5II or G9II are saved with that model\'s own V-Log photo style.'] } },
  { id: '2026-12-25-1.2.0', date: '2026-12-25', app: '1.2.0', items: {
    ko: ['[RAW 현상]에서 DNG 사진도 열 수 있어요. 라이트룸의 [향상됨] DNG는 노이즈를 지운 사진으로 열려요.',
      '윈도우 앱에서도 RAW에 AI 노이즈 제거를 쓸 수 있어요.',
      '[RAW 현상]에서 마우스 오른쪽 버튼을 누르면 설정 복사, 붙이기, 초기화 같은 메뉴가 나와요.',
      '맥 앱에서 AI 노이즈 제거가 시작되지 않은 뒤에도 앱을 다시 켜지 않고 다시 쓸 수 있어요.'],
    en: ['The [RAW] tab opens DNG photos too. DNGs enhanced in Lightroom open with the noise removed.',
      'The Windows app can now remove noise from RAW photos with AI.',
      'Right-click in the [RAW] tab for a menu with copy, paste and reset settings.',
      'On the Mac, AI noise reduction works again after a failed start without reopening the app.'] } },
  { id: '2026-12-25', date: '2026-12-25', app: '1.1.0', items: {
    ko: ['앱의 [사진 보내기]에 [RAW 현상]이 생겼어요. 파나소닉 RAW를 열어 스튜디오의 모든 LUT를 입히고, 노출·색·톤 커브·할레이션·그레인까지 조절해 JPG나 WebP로 저장해요.',
      'RAW 보정은 사진 옆의 작은 파일에도 저장돼서 폴더를 옮겨도 따라가요. 자주 쓰는 설정은 [내 프리셋]으로 저장할 수 있어요.',
      '맥 앱에서는 RAW에 AI 노이즈 제거를 쓸 수 있어요.',
      '앱의 [사진 보내기]에서 HEIF 사진을 열고, 노출·대비·온도·색조 등을 조절해서 보낼 수 있어요.',
      '[sosang 색감]이 생겼어요. 웨딩, 복숭아 소다처럼 밝고 부드러운 색감 9가지예요.',
      '예제 사진을 새로 바꾸고, 스튜디오의 색 목록을 사진으로 보면서 고를 수 있게 했어요.',
      '후지 레시피에 컬러 크롬 FX 블루가 생겼어요.'],
    en: ['The app has a new [RAW] tab in [Send photos]. Open Panasonic RAW files, apply any studio LUT, adjust exposure, colour, tone curve, halation and grain, then save as JPG or WebP.',
      'RAW edits are also saved in a small file next to each photo, so they move with the folder. Keep settings you like in [My presets].',
      'The Mac app can remove noise from RAW photos with AI.',
      '[Send photos] in the app opens HEIF photos and can adjust exposure, contrast, temperature, tint and more before sending.',
      'New [sosang looks]: nine bright, soft looks such as Wedding and Peach Soda.',
      'New sample photos, and the studio list now shows each look on a photo.',
      'Fuji recipes now have Color Chrome FX Blue.'] } },
  { id: '2026-12-22-1.0.8', date: '2026-12-22', app: '1.0.8', items: {
    ko: ['PC 첫 화면에서 [스튜디오 열기]를 왼쪽 아래로 옮겼어요. 스크롤하지 않아도 바로 보여요.'],
    en: ['On a computer, [Open the studio] on the first screen now sits at the bottom left, so you see it without scrolling.'] } },
  { id: '2026-12-22-1.0.7', date: '2026-12-22', app: '1.0.7', items: {
    ko: ['LUT이 훨씬 빨리 적용돼요. 필름을 고르거나 마우스를 올리면 색이 거의 바로 바뀌어요.',
      '레시피에서도 카드에 마우스를 올리면 고르기 전에 색감을 미리 볼 수 있어요.',
      '미리보기를 확대한 뒤 끌어도 사진이 옮겨지지 않던 문제를 고쳤어요.',
      '제조사 컬러를 둘러보다 마우스를 떼면 필름 변환 탭으로 넘어가던 문제를 고쳤어요.',
      '필름을 바꿀 때 미리보기가 위아래로 움직이던 문제를 고쳤어요.'],
    en: ['LUTs apply much faster. Colours change almost at once when you pick a film or rest the mouse on it.',
      'Recipe cards also preview their colours when you rest the mouse on them.',
      'Fixed dragging a zoomed preview not moving the picture.',
      'Fixed the library jumping back to the film tab after previewing a maker look.',
      'The preview no longer moves up and down when you switch films.'] } },
  { id: '2026-12-22', date: '2026-12-22', app: '1.0.6', items: {
    ko: ['휴대폰 스튜디오를 새로 배치했어요. 사진이 화면 위에 붙어 있어서, 바로 아래에서 필름과 인화지를 고르며 결과를 볼 수 있어요.',
      'LUT 강도를 0~100%로 조절할 수 있어요. 조절한 강도는 STD 파일에 그대로 들어가고, V-Log와 ZIP은 100%로 받아요.',
      '미리보기를 확대할 수 있어요. 더블클릭하거나 두 손가락으로 벌리고, 확대한 사진은 끌어서 옮기면 돼요.',
      'PC에서 필름이나 인화지에 마우스를 올려두면 고르기 전에 미리 볼 수 있어요. 마우스를 떼면 원래 고른 것으로 돌아와요.',
      '사진을 미리보기 어디에나 끌어 놓을 수 있고, 미리보기가 더 빨리 떠요.',
      '사파리에서 카메라 선택 칸이 얇게 보이던 문제를 고쳤어요.'],
    en: ['The studio has a new layout on phones. The picture stays at the top while you pick films and papers right below it.',
      'You can set the LUT strength from 0 to 100%. It is baked into STD files; V-Log and ZIP files stay at 100%.',
      'You can zoom the preview: double-click or pinch, then drag the picture to move it.',
      'On a computer, rest the mouse on a film or paper to preview it before choosing. Move away and your own choice comes back.',
      'Drop a photo anywhere on the preview. Previews also appear faster.',
      'Fixed the camera menu looking too thin in Safari.'] } },
  { id: '2026-12-21-1.0.5', date: '2026-12-21', app: '1.0.5', items: {
    ko: ['LUT 파일 이름을 전체 이름으로 바꿨어요(예: Portra400.cube, LeicaVivid.cube). 소니·리코·라이카 색은 앞에 제조사 이름이 붙어요.'],
    en: ['LUT files now use the full look name (for example Portra400.cube, LeicaVivid.cube). Sony, Ricoh and Leica looks start with the maker name.'] } },
  { id: '2026-12-21-1.0.4', date: '2026-12-21', app: '1.0.4', items: {
    ko: ['앱에서도 쉬운 모드를 쓸 수 있어요. 색을 고르면 USB로 연결한 카메라에 바로 넣고, 연결한 기종에 맞는 파일을 알아서 골라요. S9·L10은 SD 카드 설정 파일에 넣는 방법도 함께 안내해요.',
      '스튜디오에서 [카메라로 바로 넣기]를 LUT 다운로드보다 위로 올렸어요.'],
    en: ['Easy mode now works in the app too. Pick a look and load it straight into a camera connected over USB; the app picks the file for the connected model. On the S9 and L10 it also explains how to load through the SD card settings file.',
      'In the studio, [Load into camera] now sits above the LUT download.'] } },
  { id: '2026-12-21-1.0.3', date: '2026-12-21', app: '1.0.3', items: {
    ko: ['쉬운 모드를 새로 만들었어요. 룩을 고르고, 카메라에 맞는 파일을 받고, 카메라에 넣는 방법까지 한 단계씩 따라가면 돼요. 뒤로 가기로 이전 단계로 돌아갈 수 있고, 자세히 만지고 싶으면 왼쪽 위 버튼으로 스튜디오를 열면 돼요.',
      '라이카 룩 13가지(Classic, Contemporary, Eternal, Chrome, Teal, Brass, Bleach, Silver, Natural, Vivid, Pure, Cine, Spectra)를 LUMIX Standard용 LUT로 추가했어요.'],
    en: ['New easy mode: pick a look, get the file for your camera and follow the steps to load it, one screen at a time. Back takes you to the previous step, and the button at the top left opens the full studio.',
      'Added 13 Leica looks (Classic, Contemporary, Eternal, Chrome, Teal, Brass, Bleach, Silver, Natural, Vivid, Pure, Cine, Spectra) as LUTs for LUMIX Standard.'] } },
  { id: '2026-12-18-1.0.2', date: '2026-12-18', app: '1.0.2', items: {
    ko: ['LUMIX S9 펌웨어 2.0·2.1에 LUT를 넣을 수 있어요. 그레인 같은 LUT별 설정은 건드리지 않고, 지우기와 순서 바꾸기는 아직 카메라 메뉴나 LUMIX Lab에서 해 주세요.'],
    en: ['You can now add LUTs to a LUMIX S9 on firmware 2.0 or 2.1. Per-LUT settings such as grain are left as they are; delete or reorder LUTs in the camera menu or LUMIX Lab for now.'] } },
  { id: '2026-12-18-1.0.1', date: '2026-12-18', app: '1.0.1', items: {
    ko: ['LUMIX S9 펌웨어 2.0·2.1에서 LUT 목록을 읽을 수 있게 했어요. 이 펌웨어에 LUT를 쓰는 방법은 아직 확인하지 못해서 목록만 보여 주고 아무것도 쓰지 않아요.',
      '영어 화면에서 필름 변환·제조사 컬러 탭 글자가 칸 밖으로 넘치던 문제를 고쳤어요.',
      '앱 받기 안내에 Windows 11 스마트 앱 컨트롤이 앱을 막을 때 해결하는 방법을 넣었어요.'],
    en: ['The app can now list the LUTs on a LUMIX S9 with firmware 2.0 or 2.1. Writing to this firmware is not confirmed yet, so it only shows the list and writes nothing.',
      'Fixed the Film emulation and Maker colors tab labels spilling out of their buttons in English.',
      'The app download guide now explains what to do when Windows 11 Smart App Control blocks the app.'] } },
  { id: '2026-12-18-1.0.0', date: '2026-12-18', app: '1.0.0', items: {
    ko: ['sosang 앱의 첫 정식 버전 1.0.0이에요.',
      '레시피 화면과 레시피 가져오기 창에 FUJISTYLE 레시피 목록으로 가는 링크를 넣었어요. 앱에서는 기본 브라우저로 열려요.'],
    en: ['sosang 1.0.0, the first official release of the app.',
      'The Recipes view and the recipe import window now link to the FUJISTYLE recipe list. In the app it opens in your default browser.'] } },
  { id: '2026-12-17-0.1.19', date: '2026-12-17', app: '0.1.19', items: {
    ko: ['리코 GR의 이미지 컨트롤 6가지(비비드, 포지티브 필름, 네거티브 필름, 시네마 옐로, 시네마 그린, 크로스 프로세스)를 LUMIX Standard용 LUT로 추가했어요.',
      '필름 목록에서 필름 변환과 카메라 제조사 컬러를 나눠서 볼 수 있어요.',
      'ORWO XT 320 필름과 새 샘플 사진을 추가했어요.',
      'LUT 목록을 읽지 못한 카메라는 설정 데이터의 구조 숫자(크기와 번호만, LUT 이름이나 시리얼은 빼고)를 함께 보내요. 새 펌웨어를 지원하는 데 써요.'],
    en: ['Added the six Ricoh GR Image Controls (Vivid, Positive Film, Negative Film, Cinema Yellow, Cinema Green, Cross Processing) as LUMIX Standard LUTs.',
      'The film list can show film conversions and camera makers\' colours separately.',
      'Added ORWO XT 320 and new sample photos.',
      'When a camera\'s LUT list can\'t be read, the app now sends numbers describing the layout of its settings data (sizes and counts only, never LUT names or the serial) to help support new firmware.'] } },
  { id: '2026-12-15-0.1.18', date: '2026-12-15', app: '0.1.18', items: {
    ko: ['후지 시뮬레이션 9종의 밝기를 맞추고, ASTIA·PROVIA·VELVIA에서 하늘 색이 보라와 청록으로 갈라지던 문제와 VELVIA·ETERNA 블리치 바이패스의 피부색을 고쳤어요.',
      'macOS Ventura 같은 이전 macOS에서 비교·적용 미리보기가 "Type error"로 실패하던 문제를 고쳤어요.'],
    en: ['Evened out the brightness of the nine Fujifilm simulations, fixed skies splitting into purple and teal in ASTIA, PROVIA and VELVIA, and fixed skin tones in VELVIA and ETERNA Bleach Bypass.',
      'Fixed the Compare and Applied previews failing with "Type error" on older macOS such as Ventura.'] } },
  { id: '2026-12-15-0.1.17', date: '2026-12-15', app: '0.1.17', items: {
    ko: ['소니 알파 카메라의 크리에이티브 룩 9가지(PT, NT, VV, VV2, FL, FL2, FL3, IN, SH)를 LUMIX Standard용 LUT로 만들어 Sony 탭에 추가했어요. Imaging Edge로 같은 사진을 렌더링해 맞춘 근사치예요.',
      'LUMIX S9 펌웨어 2.0처럼 설정 저장 방식이 조금 바뀐 카메라도 LUT 목록을 읽을 수 있게 했어요. 쓰는 방법이 확인되지 않은 경우에는 목록만 보여 주고 아무것도 쓰지 않아요.'],
    en: ['Added the nine Creative Looks of Sony Alpha cameras (PT, NT, VV, VV2, FL, FL2, FL3, IN, SH) as LUMIX Standard LUTs in a new Sony tab. They are approximations fitted to Imaging Edge renders of the same photos.',
      'Cameras whose settings are stored a little differently, such as the LUMIX S9 on firmware 2.0, can now have their LUT list read. Where writing hasn\'t been confirmed, the app only shows the list and writes nothing.'] } },
  { id: '2026-12-12-0.1.16', date: '2026-12-12', app: '0.1.16', items: {
    ko: ['필름과 인화지에 ☆를 눌러 즐겨찾기할 수 있어요. 즐겨찾기한 것은 목록 맨 위에 오고, 브랜드 줄 맨 앞 ☆ 탭에서 모아 볼 수 있어요.',
      '카메라를 찾지 못하면 확인할 것(전원, USB 모드, 케이블, 다른 프로그램)을 바로 보여 주고, SD 카드로 넣는 방법으로 바로 넘어갈 수 있어요.',
      'Mac에서 카메라를 찾지 못할 때 25초 기다리던 것을 5초로 줄였어요. iPhone 같은 다른 기기가 함께 연결되어 있어도 LUMIX만 찾아요.'],
    en: ['Star films and papers with ☆. Starred ones come first in the list, and the ☆ tab at the start of the brand row gathers them.',
      'When no camera is found, the app shows what to check (power, USB mode, cable, other programs) and offers to add the LUT through the SD card instead.',
      'On a Mac, “no camera found” now comes after 5 seconds instead of 25, and other connected devices such as an iPhone are skipped.'] } },
  { id: '2026-12-10-0.1.15', date: '2026-12-10', app: '0.1.15', items: {
    ko: ['LUMIX L10(펌웨어 1.2)도 USB로 LUT 목록을 읽고 넣는 것을 확인했어요. 이제 확인된 기종으로 바로 쓸 수 있어요.',
      'L10·S9처럼 카메라 USB 모드에 LUMIX Lab이 있으면 LUMIX Lab으로 설정하세요. 없으면 PC(Tether)로 두면 돼요.'],
    en: ['Reading and adding LUTs over USB is now confirmed on the LUMIX L10 (firmware 1.2), so it writes without the experimental step.',
      'If the camera\'s USB mode list has LUMIX Lab, as on the L10 and S9, choose it. Otherwise use PC (Tether).'] } },
  { id: '2026-12-08-0.1.14', date: '2026-12-08', app: '0.1.14', items: {
    ko: ['사진 보내기에서 WebP·JPG로 바꿔도 촬영 정보(EXIF, LUT 이름)와 별점 같은 XMP 정보가 그대로 남아요.',
      '사진 보내기 화면에 키보드 단축키 안내를 넣었어요. 처음 열면 사용방법이 자동으로 나오고, 왼쪽 위 ‘사용방법’에서 언제든 다시 볼 수 있어요.',
      'macOS에서 새로 받은 앱이 ‘손상되었기 때문에 열 수 없습니다’로 막히던 문제를 고쳤어요. 처음 열 때는 ‘그래도 열기’로 열 수 있어요.',
      '32GB 이하 SD 카드의 8자 파일 이름 제한과 LUMIX Lab 앱에 넣는 방법을 다운로드 버튼 아래에 안내해요.'],
    en: ['Send photos now keeps the shooting data (EXIF, LUT name) and XMP data such as ratings when converting to WebP or JPG.',
      'Send photos shows its keyboard shortcuts. The guide opens on your first visit and stays under “How to use” at the top left.',
      'Fixed macOS saying a freshly downloaded app “is damaged and can’t be opened.” The first time, open it with “Open Anyway.”',
      'Below the download button: the 8-character name limit on SD cards of 32 GB or less, and how to add LUTs with the LUMIX Lab app.'] } },
  { id: '2026-12-01-0.1.13', date: '2026-12-01', app: '0.1.13', items: {
    ko: ['LUMIX S9, G9II, S5II, S5IIX처럼 새 형식으로 설정을 저장하는 카메라도 LUT 목록을 읽고 LUT를 넣을 수 있어요. 이 카메라들에서는 LUT 지우기를 아직 막아 두었어요.'],
    en: ['Cameras that store settings in the newer format, such as the LUMIX S9, G9II, S5II and S5IIX, can now read their LUT list and take new LUTs. Deleting LUTs stays off on them for now.'] } },
  { id: '2026-11-30', date: '2026-11-30', items: {
    ko: ['데이터시트로 만든 실험 필름 6종을 추가했어요: Kodak Vision2 250D·100T·200T, Vision2 Expression 500T, EXR 200T, AgfaPhoto Vista 200. 실제 필름과 비교하지 않은 초안이라, 비슷한 기존 필름과 차이가 작을 수 있어요.',
      '같은 필름의 다른 감도(Portra 160·400·800 등)를 한 줄로 묶었어요. 필름 위에 마우스를 올리면 감도를 고를 수 있어요.',
      '휴대폰에서는 필름과 인화지 선택이 미리보기 위에 와요.',
      'Fujifilm ETERNA-CP 3523XD 인화를 보정해 중간 회색이 다른 영화용 프린트 필름(2383)과 비슷한 밝기로 나와요. 이전보다 조금 어두워요.'],
    en: ['Added 6 experimental films made from datasheets: Kodak Vision2 250D, 100T and 200T, Vision2 Expression 500T, EXR 200T and AgfaPhoto Vista 200. They are drafts not compared with real film, so they may look close to similar films already here.',
      'Speeds of the same film (Portra 160, 400, 800 and so on) now share one row. Hover over a film to pick its speed.',
      'On phones, film and paper choices now sit above the preview.',
      'Fujifilm ETERNA-CP 3523XD prints were recalibrated so mid-gray comes out about as bright as on other print films (2383). They are a little darker than before.'] } },
  { id: '2026-11-29-0.1.12', date: '2026-11-29', app: '0.1.12', items: {
    ko: ['카메라 LUT 목록을 읽지 못했을 때도 문의하기에 카메라 기종과 펌웨어가 자동으로 채워져요.'],
    en: ['The contact form now fills in the camera model and firmware even when reading its LUT list failed.'] } },
  { id: '2026-11-27-0.1.11', date: '2026-11-27', app: '0.1.11', items: {
    ko: ['USB 테더 연결이 없는 카메라(예: L10)도 SD 카드의 카메라 설정 파일로 LUT를 넣을 수 있어요. LUT 관리의 SD 카드 탭이나 카메라에 바로 등록의 "설정 파일에 바로 등록"을 쓰세요.',
      'LUT를 넣을 때 기종 제한이 없어졌어요. 후지 필름 시뮬레이션도 L10에 넣을 수 있어요.'],
    en: ['Cameras without a USB tether connection (such as the L10) can take LUTs through the camera settings file on the SD card. Use the SD card tab in LUT manager, or "Register in the settings file" under Register on camera.',
      'Adding LUTs no longer depends on the camera model. Fujifilm simulations can go on the L10 too.'] } },
  { id: '2026-11-25-browser-print', date: '2026-11-25', app: '0.1.10', items: {
    ko: ['중립 현상과 제조사 기준 인화 LUT는 이제 브라우저에서 만들어요. 예전에 받은 파일과 숫자가 아주 조금 다를 수 있지만 눈으로는 구분되지 않아요.',
      '인화 미세 조정을 바꾼 LUT도 카메라별 ZIP으로 받을 수 있어요.',
      '필름 목록을 나눠 받아서 첫 화면이 더 빨리 열려요.',
      '카메라 메뉴에서 LUT 순서를 바꾼 뒤에도 앱에서 위치를 바꿀 수 있어요.'],
    en: ['Neutral and manufacturer lab-aim print LUTs are now made in your browser. The numbers may differ very slightly from files you downloaded before, but not visibly.',
      'LUTs with adjusted print fine-tuning can now be downloaded as a per-camera ZIP too.',
      'The film list now loads in parts, so the first screen opens faster.',
      'You can rearrange LUTs in the app even after reordering them in the camera menu.'] } },
  { id: '2026-11-25-0.1.9', date: '2026-11-25', app: '0.1.9', items: {
    ko: ['중립 현상이 버튼으로 돌아왔어요. 누르면 인화 미세 조정이 모두 0이 돼요.',
      '사이트에서 데스크톱 앱 소개와 다운로드를 볼 수 있어요.'],
    en: ['Neutral development is back as a button. It sets every Print fine-tuning value to 0.',
      'The site now introduces the desktop app and links its downloads.'] } },
  { id: '2026-11-25', date: '2026-11-25', app: '0.1.8', items: {
    ko: ['현상 방법에서 중립을 뺐어요. 인화 미세 조정의 "중립 (0)" 버튼을 누르면 같은 결과가 나와요.',
      '인화 미세 조정 슬라이더 옆 칸에 숫자를 직접 입력할 수 있어요.'],
    en: ['Neutral is no longer a development option. The "Neutral (0)" button in Print fine-tuning gives the same result.',
      'Type values directly in the boxes beside the Print fine-tuning sliders.'] } },
  { id: '2026-11-24', date: '2026-11-24', app: '0.1.7', items: {
    ko: ['언어 버튼 옆에서 지금까지의 업데이트 내역을 볼 수 있어요.',
      '새로 추가된 필름과 인화지에 NEW 표시가 붙어요.',
      '현상 방법은 처음부터 추천 현상으로 선택돼요.'],
    en: ['See the update history from the button beside the language switch.',
      'Newly added films and print films carry a NEW badge.',
      'The recommended development is now selected by default.'] } },
  { id: '2026-11-23', date: '2026-11-23', app: '0.1.6', items: {
    ko: ['S1II가 아닌 카메라용 LUT를 브라우저와 앱이 직접 만들어요. 받는 파일의 내용은 이전과 똑같아요.',
      '데스크톱 앱은 0.1.6으로 업데이트해야 다른 카메라의 다운로드와 카메라 등록이 다시 돼요.'],
    en: ['LUTs for cameras other than the S1II are now built in your browser or the app. The files you get are identical to before.',
      'Update the desktop app to 0.1.6 to download and register LUTs for other cameras again.'] } },
  { id: '2026-11-22', date: '2026-11-22', app: '0.1.4 · 0.1.5', items: {
    ko: ['앱과 사이트에 문의 창을 넣었어요.',
      '카메라 메뉴에서 순서를 바꾼 LUT 칸은 앱이 건드리지 않아요.',
      '카메라 작업 중에 앱을 닫으면 작업을 마친 뒤 닫혀요.',
      '설정 쓰기가 실패하면 카메라를 다시 읽어 맞추고, 화면 오류 몇 가지를 고쳤어요.'],
    en: ['Added a contact form to the app and the site.',
      'The app leaves alone LUT slots you reordered in the camera menu.',
      'Closing the app during a camera operation now waits for it to finish.',
      'After a failed settings write the app reads the camera again, and a few screen bugs are fixed.'] } },
  { id: '2026-11-17', date: '2026-11-17', app: '0.1.2 · 0.1.3', items: {
    ko: ['카메라 안 LUT의 순서를 앱에서 바꿀 수 있어요.',
      '카메라가 지금 쓰는 사진·영상 LUT를 표시해요.',
      'LUT 관리와 사진 보내기에 사용방법 영상을 넣었어요.',
      '제조사 기준 인화와 데이터시트 기반 필름·인화지 프로필을 더했어요.'],
    en: ['Rearrange the LUTs in your camera from the app.',
      'Shows which LUT the camera uses for photos and for video.',
      'How-to videos in the LUT manager and photo sending.',
      'Added manufacturer lab-aim prints and datasheet-based film and paper profiles.'] } },
  { id: '2026-11-16', date: '2026-11-16', items: {
    ko: ['앱에서 카메라로 사진(JPG)을 보낼 수 있어요.', '사이트 주소가 sosang.app이 됐어요.'],
    en: ['Send photos (JPG) from the app to your camera.', 'The site now lives at sosang.app.'] } },
  { id: '2026-11-15', date: '2026-11-15', app: '0.1.1', items: {
    ko: ['sosang 데스크톱 앱(macOS·Windows)이 나왔어요. USB로 LUMIX 카메라에 LUT를 바로 등록해요.',
      'LUT 여러 개를 한 번에 넣고 지우고, 끌어다 놓을 수 있어요.',
      '쓰기 전에 카메라를 백업하고 복원할 수 있어요.',
      '새 버전이 나오면 앱이 알려 주고 스스로 업데이트해요.'],
    en: ['The sosang desktop app (macOS and Windows) is here. Register LUTs on your LUMIX camera over USB.',
      'Add and delete several LUTs at once, with drag and drop.',
      'Back up and restore the camera before writing.',
      'The app tells you about new versions and updates itself.'] } },
  { id: '2026-11-14', date: '2026-11-14', items: {
    ko: ['맑은 하늘에 생기던 청록 띠를 없앴어요. 모든 카메라의 STD LUT를 새로 만들었으니 다시 받아 주세요.',
      '인화 미세 조정에 E(인화 노출)와 F(페이드)가 생겼어요.'],
    en: ['Removed the cyan band in clear skies. Every camera STD LUT was rebuilt, so please download them again.',
      'Print fine-tuning gains E (print exposure) and F (fade).'] } },
  { id: '2026-11-05', date: '2026-11-05 ~ 11-07', items: {
    ko: ['필름마다 추천 현상과 추천 인화지를 골라 줘요.', '인화 필터 슬라이더를 넣었어요.', '추천 조합 갤러리를 열었어요.', '조정하는 동안 미리보기가 화면에 계속 보여요.'],
    en: ['Recommended development and paper for each film.', 'Added print filter sliders.', 'Opened the recommended-combination gallery.', 'The preview stays in view while you adjust.'] } },
  { id: '2026-11-03', date: '2026-11-03', items: {
    ko: ['후지 필름 시뮬레이션을 넣었어요.', '공개 사이트를 열었어요. 한국어와 영어를 지원해요.'],
    en: ['Added Fujifilm film simulations.', 'The public site opened, in Korean and English.'] } },
  { id: '2026-11-02', date: '2026-11-02', items: {
    ko: ['첫 버전: 필름 룩을 LUMIX STD·V-Log LUT로 만들어요.', '슬라이드 필름 룩을 넣었어요.'],
    en: ['First version: film looks as LUMIX STD and V-Log LUTs.', 'Added slide film looks.'] } },
]
