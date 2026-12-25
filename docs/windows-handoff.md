# Claude 세션 인계

처음 작성: 2026-11-15(macOS → Windows 인계). 고침: 2026-12-01, macOS에서 0.1.13을 함께 배포한 뒤의 상태로 맞춤.
이 프로젝트를 이어 받는 Claude 세션(macOS, Windows 모두)은 이 문서를 먼저 읽고 시작합니다. 작업이 끝나면 이 문서를 지금 상태에 맞게 고칩니다.

**답변은 항상 한국어로 합니다.** 코드, 명령어, 식별자는 그대로 둡니다.

## 기술 개요

- sosang 웹앱을 바탕으로 만든 데스크톱 앱입니다.
  - 화면은 웹과 같은 React 코드(`src/`)를 씁니다.
  - 카메라 통신과 파일 처리는 Rust로 만들었습니다.
  - 앱 틀은 Tauri v2입니다.

### 카메라 통신

USB로 연결한 LUMIX와 PTP로 통신해서, SD 카드 없이 LUT 라이브러리를 읽고 씁니다. 명령의 세부는 코드(`crates/lumix-ptp`)에 있습니다.

- 설정 전체를 한 덩어리로 읽고, LUT 칸만 고친 뒤 체크섬을 다시 계산해서 통째로 씁니다.
- 쓰기 전에는 원본을 백업합니다. 쓴 뒤에는 다시 읽어 비교하고, 다르면 원본으로 되돌립니다.
- 운영체제별 전송 계층은 다음과 같습니다. 나머지(`crates/lumix-lut`, `crates/lumix-ptp/src/lib.rs`)는 공통입니다.
  - macOS `crates/lumix-ptp/src/mac.rs`
    - ImageCaptureCore를 씁니다.
  - Windows `crates/lumix-ptp/src/windows.rs`
    - WPD(Windows Portable Devices)를 씁니다.
    - 카메라는 Windows 기본 MTP 드라이버에 잡힌 그대로 둡니다. 드라이버를 바꾸지 않습니다.
    - MTP 제조사 확장 명령을 이 순서로 보냅니다: 실행 → 데이터 읽기/쓰기를 나눠 반복 → 전송 끝.
    - COM은 세션마다 하나씩 둔 작업 스레드에서만 다룹니다.
- 카메라 USB 모드는 **PC(Tether)**로 둡니다. LUMIX Tether 앱은 끕니다. 켜 두면 그 앱이 장치를 먼저 잡습니다.

자세한 근거는 아래 문서에 있습니다.
- `docs/camera-lut-library.md`: 설정 파일 구조, 안전 장치, 실기 확인 기록
- `docs/cloudflare.md`: 서버, 앱 릴리스 절차

## 지금까지 된 것 (`main`에 합침, 2026-11-16)

- macOS와 Windows 카메라 통신이 모두 끝났습니다. DC-S1M2 펌웨어 1.5, USB로 두 운영체제에서 확인했습니다.
  - 읽기를 확인했습니다.
  - 원본 그대로 다시 쓰고 읽어 보니 바이트가 같았습니다.
  - 테스트 LUT를 등록했고, 카메라에서 적용되는 것까지 봤습니다.
  - 앱 화면에서 등록, 삭제, 백업 되돌리기를 확인했습니다.
- 배포: macOS는 `.app` 업데이트, Windows는 NSIS 설치 파일입니다. 둘 다 업데이트 서명을 붙입니다.
  - `scripts/release-app.mjs`가 실행한 컴퓨터의 플랫폼(`darwin-aarch64` 또는 `windows-x86_64`)을 만듭니다.
  - 같은 버전의 다른 플랫폼 항목은 그대로 둡니다.
- 사진 보내기(`#send`, `docs/photo-sending.md`). Windows에서도 빌드와 테스트가 통과했고, 실제 사진으로는 아직 시험하지 않았습니다.
- 카메라에서 고른 LUT는 사진 모드와 영상 모드를 모두 읽고, 어느 쪽에서든 고른 칸은 지우지 않습니다. 사진 모드에 LUT가 없을 때 지우기가 모두 막히던 문제를 고쳤습니다.
- LUT 위치 바꾸기: 화면에서 순서를 다 바꾼 뒤 한 번에 씁니다(`docs/camera-lut-library.md`의 "위치 바꾸기"). Windows와 macOS 실기로 확인했습니다.
- 여러 개 지우기 확인 창은 체크하면 표 아래에 붙어 화면 하단을 따라옵니다.
- 배포 현황(2026-12-01): **macOS와 Windows 모두 0.1.13**입니다. 서버 `/app/latest.json`에 `darwin-aarch64`와 `windows-x86_64`가 함께 있고, GitHub 릴리스 페이지(태그 `app`)의 DMG와 설치 파일도 0.1.13입니다. 두 파일 모두 이 Mac에서 빌드했습니다.
- 브랜치(2026-11-25): **`main` 하나만 씁니다.** 작업 브랜치 `feat/camera-lut-core`는 `main`에 합친 뒤 지웠습니다. Windows에서 그 브랜치를 받아 두었다면 `git checkout main && git pull`로 옮기고 `git branch -d feat/camera-lut-core`로 지웁니다.
- GitHub 릴리스는 버전 없는 대표 페이지 하나(태그 `app`)로 바꿨습니다. 배포할 때 `--github`를 붙이면 그 페이지의 설치 파일과 버전 줄이 갱신됩니다(`docs/cloudflare.md`의 "앱 릴리스").

## 지켜야 할 규칙

- **카메라에 쓰는 작업(등록, 삭제, 되돌리기, 원본 그대로 쓰기)은 매번 사용자에게 허락을 받은 뒤에 합니다.** 읽기는 허락 없이 해도 됩니다.
- **카메라 시리얼 번호를 출력하거나 로그에 남기지 않습니다.**
  - Windows PnP 장치 ID에도 시리얼이 들어갈 수 있으므로 오류 메시지에 넣지 않습니다.
- **카메라 설정 캡처와 백업은 커밋하지 않습니다.** 해당 위치는 아래와 같고, 모두 `.gitignore`에 들어 있습니다.
  - `crates/**/fixtures/local/`
  - `camera-backups/`
  - 앱 데이터 폴더의 `camera-backups`
- `reddit-post/`는 건드리지 않고 커밋하지 않습니다.
- 커밋 메시지 끝에는 `Co-Authored-By` 줄을 넣습니다. 푸시와 배포는 사용자가 말할 때만 합니다.
- 업데이트 서명 키(`~/.tauri/sosang-updater.key`)를 저장소에 넣거나 채팅에 붙여 넣지 않습니다. macOS와 Windows는 같은 키로 서명합니다.

## 새 PC 준비

Windows에서 필요한 것:
- Git, Node.js 22.12 이상
- Rust(rustup, MSVC 툴체인)
- Visual Studio Build Tools의 "C++를 사용한 데스크톱 개발"
- WebView2: Windows 10/11 기본 포함

macOS에서는 Git, Node.js 22.12 이상, Rust, Xcode Command Line Tools가 필요합니다.

macOS에서 Windows 앱까지 빌드하려면(`npm run release:app -- --platform windows` 또는 `all`) 다음도 필요합니다. Homebrew는 Apple Silicon용(`/opt/homebrew`)이어야 합니다.

```bash
rustup target add x86_64-pc-windows-msvc
```

```bash
cargo install --locked cargo-xwin
```

```bash
/opt/homebrew/bin/brew install llvm lld nsis
```

`app-release/`는 git에 없어서 폴더마다 내용이 다릅니다. 사이트 배포는 서버의 앱 릴리스보다 오래됐거나 플랫폼이 빠진 `app-release/`면 멈춥니다. 그때는 최신 `app-release/`를 복사해 옵니다.

```bash
git clone -c core.autocrlf=false https://github.com/lee-juncheol/sosang.git
cd sosang
npm ci
node scripts/run-web.mjs test
cargo test -p lumix-lut -p lumix-ptp
```

`lumix-lut`의 실기 캡처 테스트는 `tests/fixtures/local/`이 없으면 건너뜁니다. 정상입니다.

## 남은 일

- **먼저 확인:** 0.1.3~0.1.13은 맥과 Windows 모두 실행 확인 없이 배포했습니다. Windows는 둘 다 macOS에서 크로스 빌드했습니다. 실제 Windows에서 설치, 실행, 카메라 연결, 사용방법 영상, WebP 변환을 확인하고, 문제가 있으면 Windows에서 다시 빌드해 배포합니다.
- macOS: 카메라를 쓰던 앱 프로세스를 강제로 끄면, 새 프로세스(앱, `probe`)가 케이블을 다시 꽂을 때까지 카메라를 찾지 못합니다(ImageCaptureCore 목록에도 없음, 2026-11-17 두 번 재현). 원인은 카메라 세션을 닫지 않고 프로세스가 끝나는 것으로 봅니다.
  - 그래서 카메라 작업 중에 창을 닫거나 종료(Cmd+Q, 메뉴)하면, 앱은 새 작업을 막고 지금 작업과 세션 닫기가 끝난 뒤에 닫히도록 했습니다(`camera::exit_when_idle`). 그동안 화면 아래에 "카메라 작업이 끝나면 앱이 닫힙니다."가 뜹니다. macOS 기본 Quit 메뉴는 프로세스를 바로 끝내므로, 앱이 종료를 요청하는 Quit 항목으로 바꿨습니다.
  - 강제 종료, Dock의 "종료", 로그아웃은 여전히 막을 수 없습니다. 그 뒤 카메라를 못 찾으면 케이블을 다시 꽂습니다.
  - 실기 확인(2026-11-22, macOS, DC-S1M2 fw 1.5, 읽기만): 디버그 앱의 시작 확인(`SOSANG_CAMERA_SELFCHECK=1`)으로 목록을 읽는 중에 Quit 메뉴(2.8초)와 창 닫기(2.1초)를 눌렀더니, 두 번 모두 읽기(6.4초)가 끝난 뒤 정상 종료했습니다. 매번 다시 켜자마자 케이블을 다시 꽂지 않고 카메라를 찾았습니다(0.1~0.2초). 화면 안내 문구와 Windows는 아직 보지 않았습니다.
- Windows 코드 서명이 없어서 처음 설치할 때 SmartScreen 경고가 뜹니다. 서명할지는 사용자와 정합니다.
- macOS 공증은 아직 하지 않았습니다.
- 저장소에 CI가 없어서 테스트는 손으로 돌립니다.
- 사진 보내기를 Windows에서 실제 JPG로 시험합니다.
- 사용자 피드백: 파일 검증(쓰기 뒤 다시 읽기)이 가끔 1분쯤 걸린다고 합니다. Windows에서 같은 내용을 3번 다시 쓸 때는 매번 5.5초였고 재현되지 않았습니다. 내용이 바뀌는 쓰기에서 늦어지는지, macOS 카메라 찾기가 늦은지 데이터를 더 모은 뒤 다시 봅니다.
- 스튜디오의 "카메라에 바로 등록"은 한 번에 LUT 하나라, 여러 개를 넣으면 매번 25초와 백업 하나가 생깁니다. 백업은 지워지지 않고 쌓입니다(8.8MB씩). 묶어 넣기와 백업 개수 제한은 아직 하지 않았습니다.

## 작업 기록

세션마다 무엇을 했고 무엇이 걸렸는지 짧게 남깁니다. 결과(지금 상태)는 위 절에, 경위와 다음 세션이 알아야 할 점은 여기에 둡니다.

### 2026-11-15 ~ 16, Windows 11 (첫 Windows 세션)

**준비**
- Rust(MSVC)와 VS Build Tools(C++ 데스크톱 개발)를 winget으로 설치했습니다. Git, Node, WebView2는 이미 있었습니다.
- 저장소가 7.8GB라 받는 데 5분 넘게 걸립니다.
- 이 PC의 git 전역 설정이 `core.autocrlf=true`여서, 받은 텍스트 파일이 CRLF로 바뀌고 바이트를 비교하는 테스트가 실패했습니다. 저장소에 `core.autocrlf=false`를 설정하고 다시 받았습니다. 새로 받을 때는 `git clone -c core.autocrlf=false`를 씁니다.
- 커밋 작성자는 macOS와 같은 `dlwnscjf11`입니다(저장소 설정).

**코드**
- Windows 경로 문제를 고쳤습니다(`5f6b8417`, `d31dddcd`).
  - `URL.pathname`을 파일 경로로 쓰면 `C:\C:\...`가 됩니다. `fileURLToPath`를 씁니다.
  - `/public` 같은 가짜 루트는 `path.resolve`에서 `C:\public`이 됩니다.
  - Windows `tar` 목록은 줄 끝이 CRLF입니다.
- `windows.rs`를 WPD로 만들었습니다(`5f6b8417`). 저장소 안의 `windows` 모듈과 `windows` 크레이트 이름이 겹치므로, 모듈 안에서는 `::windows::`로 크레이트를 부릅니다.
- `release-app.mjs`에 Windows(NSIS)를 추가했고, 같은 버전의 다른 플랫폼을 서버에서 받아 함께 싣게 했습니다(`e1529974`). `--version`은 `package-lock.json`도 고칩니다(`3bd47b45`).

**실기 확인**
- 결과는 `docs/camera-lut-library.md`의 실기 확인 기록에 있습니다.
- 사용자가 확인 중에 37~39번 칸의 FUJI LUT를 앱에서 지웠습니다. 그 전 백업은 앱 데이터 폴더에 있습니다.
- 카메라가 PC에 안 잡힐 때는 Windows USB 장치 목록에 Panasonic(VID `04DA`)이 없었습니다. 포트나 케이블을 바꾸니 휴대용 장치 "DC-S1M2"로 잡혔습니다. 앱 문제와 구분할 때 이 목록을 먼저 봅니다.

**배포**
- 서명 키를 macOS에서 옮겨 `%USERPROFILE%\.tauri\sosang-updater.key`에 두었습니다. 비밀번호는 터미널에서 사용자가 직접 입력합니다. Claude의 셸은 대화형이 아니라서 비밀번호 입력, GitHub 로그인, Cloudflare 로그인은 앱의 터미널 탭에서 실행합니다.
- 0.1.0 Windows를 macOS 0.1.0과 같은 업데이트 정보로 배포했고, 이어서 아이콘을 바꾼 0.1.1(Windows만)을 배포했습니다.
- 설치된 0.1.0이 배너에서 0.1.1로 업데이트되는 것을 확인했습니다. 업데이트 뒤 바탕화면 아이콘이 한동안 예전 그림으로 보였는데, 탐색기 아이콘 캐시 탓이었고 시간이 지나 바뀌었습니다.
- Cloudflare(`wrangler login`)와 GitHub(`gh auth login`, 계정 `lee-juncheol`)에 이 PC에서 로그인해 두었습니다.

**GitHub**
- 릴리스 v0.1.0을 "sosang for Mac & Windows"로 고쳤습니다.
  - Windows 0.1.1 설치 파일(`sosang_0.1.1_x64-setup.exe`)을 첨부했습니다.
  - 그래서 지금 한 릴리스에 Mac 0.1.0 DMG와 Windows 0.1.1이 섞여 있습니다. macOS 0.1.1이 나오면 v0.1.1 릴리스를 새로 만들어 맞춥니다.
- PR #1(https://github.com/lee-juncheol/sosang/pull/1, `feat/camera-lut-core` → `main`)을 만들고 2026-11-16에 머지 커밋으로 합쳤습니다. 그 뒤로도 `feat/camera-lut-core`에서 작업하다가, 2026-11-25에 0.1.7까지를 `main`에 빨리감기로 합치고 이 브랜치는 로컬과 GitHub에서 지웠습니다. 지금은 `main`만 씁니다.

### 2026-11-16, Windows 11 (두 번째 Windows 세션)

- GitHub 기록을 다시 쓴 뒤의 재동기화를 안내대로 했습니다. 이 PC에만 있던 변경은 없었고, 옛 기록과의 차이는 Mac에서 지운 문서 5줄뿐이었습니다. 이 문서에 적힌 커밋 번호도 새 번호로 바꿨습니다.
- 사진 보내기: `photo-courier`(libwebp 포함)가 MSVC로 빌드되고 `cargo test -p photo-courier` 10개, 웹 테스트 105개가 통과했습니다. 앱의 사진 보내기 화면도 뜹니다(단축키 안내가 Ctrl+Enter).
- 사용자 제보: S1M2를 쓰는 사용자의 LUT 관리에서 체크박스와 삭제가 모두 꺼져 있었습니다("선택된 LUT를 읽지 못해 지우기를 막아 두었습니다").
  - 원인: 사진 모드에서 LUT를 쓰지 않을 때의 "LUT 없음" 값을 앱이 "못 읽음"으로 처리했습니다. 영상 모드 선택은 사진 모드와 따로 저장됩니다.
  - 카메라 모드를 바꿔 가며 읽기만으로 확인했고, 자세한 구조는 `docs/camera-lut-library.md`의 "삭제와 선택 상태"에 적었습니다.
  - `SettingsBlob::selected_entries`가 두 항목을 읽어 고른 칸 목록을 돌려줍니다. 앱(`Library.selected`)도 숫자 하나에서 목록으로 바뀌었습니다.
  - 확인에 쓴 캡처는 `crates/lumix-lut/tests/fixtures/local/`(git 제외)에 `s1m2_fw15_photo37_video_none.bin`, `s1m2_fw15_photo37_video1.bin`, `s1m2_fw15_photo_none_video1.bin`로 두었습니다. macOS에는 없으니 그쪽에서는 이 테스트가 건너뜁니다.
- 확인 뒤 카메라는 사진 모드 스탠더드, 영상 모드 ARRI 709인 상태입니다(사용자가 직접 바꿈).

### 2026-11-17, Windows 11 (세 번째 Windows 세션)

- 여러 개 지우기 확인 창을 표 아래로 옮기고 화면 하단에 붙도록 했습니다(`position: sticky`).
- LUT 위치 바꾸기를 넣었습니다: `SettingsBlob::rearranged`, `lumix_ptp::rearrange_luts`, 앱 명령 `camera_rearrange_luts`, LUT 관리의 "위치 바꾸기"(끌어다 놓기와 ↑↓로 두 칸 맞바꾸기, 다 옮긴 뒤 한 번에 적용).
  - 실기: 29↔30번을 맞바꿔 바이트 단위로 확인했고, 카메라에서도 맞게 적용됐습니다. 사용자 뜻으로 되돌리지 않았습니다.
- 검증 시간 피드백은 재현되지 않아 보류했습니다(위 "남은 일").
- Windows 0.1.2를 배포했고, GitHub 릴리스를 대표 페이지(태그 `app`)로 바꿨습니다.
  - 기존 v0.1.0 릴리스를 태그 `app`으로 옮겼습니다. 주소가 `/releases/tag/v0.1.0`에서 `/releases/tag/app`으로 바뀌었고, 저장소 안에는 옛 주소를 쓰는 곳이 없었습니다. git 태그 `v0.1.0`은 그대로 둡니다.
  - Mac DMG는 이름만 `sosang-mac-apple-silicon.dmg`로 바꿨고, 내용은 여전히 0.1.0입니다.

### 2026-11-17, macOS (0.1.2 배포)

- 작업 폴더(`film-lab`)에 커밋하지 않은 다른 작업(파이프라인, 새 LUT, `src/` 화면 파일)이 있어서, `git worktree`로 `origin/feat/camera-lut-core`(`4df2e602`, 이 브랜치는 지금 지워졌고 같은 커밋이 `main`에 있음) 그대로인 폴더를 따로 만들어 테스트, 빌드, 배포를 했습니다. 다음에도 작업 폴더가 깨끗하지 않으면 같은 방법을 씁니다.
- 테스트: 웹 107개, `cargo test -p lumix-lut -p lumix-ptp -p photo-courier` 모두 통과(Windows 캡처를 쓰는 테스트는 건너뜀).
- 실기(macOS 전송, DC-S1M2 fw 1.5): 목록 읽기에서 사진 모드 스탠더드여도 지우기가 열리고, 영상 모드의 1번 ARRI 709에 "카메라에서 선택됨"이 붙었습니다. 위치 바꾸기로 2↔3번을 맞바꿔 쓰고 다시 읽기 확인, 카메라 메뉴에서도 확인했습니다. 사용자 뜻으로 되돌리지 않았습니다(지금 2번 Ektar100PEFC, 3번 C200CAFC).
- 카메라가 USB(PTP)에 잡혀 있는데 앱과 ImageCaptureCore 모두 "카메라를 찾지 못함"이던 때가 있었습니다. 카메라를 쓰던 디버그 앱을 강제로 끈 뒤였고, 케이블을 다시 꽂으니 풀렸습니다.
- 이 Mac의 기본 `node`는 14라서 wrangler가 뜨지 않습니다. `scripts/run-web.mjs`가 쓰는 Node 22+로 `npm ci`와 배포를 합니다.
- `release:app -- --deploy --github`로 macOS 0.1.2를 배포했습니다. 서버의 Windows 0.1.2 항목을 함께 실었고, 릴리스 페이지의 DMG와 Mac 버전 줄, SHA-256이 바뀌었습니다.

### 2026-11-17, macOS (사용방법 영상)

- film-lab에 커밋하지 않고 남아 있던 작업(제조사 기준 인화, 데이터시트 프로파일, LUT 253개, 화면 다듬기)을 사용자 뜻으로 `c813209c`로 커밋했습니다. 웹 테스트와 `tsc`만 확인했고 파이프라인 테스트는 돌리지 않았습니다.
- LUT 관리와 사진 보내기에 "사용방법" 버튼과 영상 레이어(`src/FeatureGuide.tsx`)를 붙였습니다. 영상은 `public/guides/{lut-manager,photo-sending}-{ko,en}.mp4`(+ 표지 `.jpg`).
- 녹화 방법(다시 찍을 때): 디버그 앱 번들을 띄우고 `screencapture -v -V <초> -l <창 ID>`로 앱 창만 녹화(가려져도 됨). 창 그림자와 제목 줄을 잘라 1280×832로 줄이고, 1.4~1.5배 빠르게 한 뒤 H.264 0.65~0.9 Mbps로 다시 인코딩했습니다(AVFoundation 스크립트, 저장소 밖). 이 Mac에는 ffmpeg가 없습니다.
- LUT 관리 영상은 카메라에 쓰지 않고 적용 직전까지만 보여 줍니다. 파일·폴더 선택 창은 Finder 사이드바(개인 폴더)가 보여서 영상에서 뺐습니다. 사진 보내기 데모 사진은 사이트의 샘플 사진을 JPG로 바꾼 것입니다.

### 2026-11-18 ~ 19, macOS (사이트 배포, Windows 크로스 빌드)

- `6a5f8506`까지 GitHub에 올렸습니다. `c813209c`가 2.9GB라 GitHub의 push 한도(2GB)를 넘어서, LUT를 임시 브랜치로 나눠 올린 뒤 지웠습니다. `/usr/local/bin/git`(2.15)은 이 방식에서 이미 올린 파일을 다시 보내므로 `/usr/bin/git`을 썼습니다.
- 사고: film-lab에서 사이트를 배포했을 때 그 폴더의 오래된 `app-release/`(0.1.0)가 함께 올라가, 서버의 앱 업데이트 정보가 0.1.0으로 돌아가고 0.1.2 업데이트 파일이 404가 됐습니다. 같은 커밋을 0.1.2 파일과 함께 다시 배포해 복구했고, 재발을 막는 검사(`scripts/check-app-release.mjs`)를 넣었습니다.
  - 2026-11-22 보강: 같은 버전이라도 서버와 서명이 다른 플랫폼은 로컬 릴리스가 더 최근(`pub_date`)일 때만 올라갑니다. 사이트 빌드는 올리는 업데이트 파일마다 앱 공개키로 서명을 확인합니다. `release:app`은 다른 플랫폼 항목을 서버에서 먼저 가져오고 그 파일을 매번 새로 받습니다. 그래서 다른 PC에서 같은 버전을 다시 빌드해 배포했다면, 이 PC의 예전 `app-release/`로는 배포가 멈춥니다. 서버 것을 받아 오거나 `release:app`을 다시 실행합니다.
- `release:app`에 `--platform mac|windows|all`을 넣었습니다. macOS에서 Windows 설치 파일 빌드와 임시 키 서명까지 확인했습니다. 실제 Windows 실행은 아직입니다.
- 크로스 빌드의 libwebp는 SSE4.1 없이 SSE2로 컴파일됩니다(`scripts/windows-cross/`). Windows에서 빌드한 앱보다 WebP 변환이 조금 느릴 수 있습니다.
- 0.1.3을 `release:app -- --platform all`로 빌드하고, DMG를 따로 만든 뒤 사이트와 GitHub 릴리스 페이지에 배포했습니다. 업데이트 파일 서명은 앱의 공개키로 검증했고, 서버와 릴리스 페이지의 파일이 빌드 결과와 같은 것도 확인했습니다.

### 2026-11-22, macOS (점검 반영, 0.1.4 배포)

- 서브 에이전트 셋으로 웹 화면, 데스크톱·카메라 코드, 배포·보안·문서를 점검하고 꼭 고칠 것을 반영했습니다: 공용문서의 바이트 수준 설명 정리, 카메라 작업 중 종료 처리(실기 확인), 쓰기 실패 뒤 다시 읽어 확인, 잘린 DeviceInfo에서 멈추지 않기, 라이선스 링크·LUT 받기 실패 안내·사진 보내기 미리보기, 같은 버전의 예전 빌드 배포 막기.
- 0.1.4를 `--platform all`로 빌드해 사이트와 GitHub 릴리스 페이지에 배포했습니다. 새 배포 검사(업데이트 파일 서명 확인)를 통과했고, 서버와 릴리스 페이지의 파일이 빌드 결과와 같은 것을 확인했습니다.
- 남은 점검 항목(고치면 좋은 것): 주소 해독 함수의 한글 처리, 작업 중 창의 Tab 이동, 백업 날짜 언어, 취소 뒤 남는 슬롯 선택, 쓰지 않는 파일(`src/ReviewSamples.tsx`, `src/REHEARSAL.md`), 소스 묶음을 git 기준으로, `release:app`의 버전 변경 순서, `docs/cloudflare.md`의 `--platform` 설명.

- 사용자가 카메라 메뉴에서 LUT 순서를 바꾼 뒤 읽어 보니, 카메라는 이름만 옮기고 LUT 데이터는 제자리에 두었습니다(자세한 내용은 `docs/camera-lut-library.md`의 "카메라 메뉴에서 순서를 바꿨을 때"). 앱이 그런 칸을 덮어쓰면 다른 LUT를 덮어쓰게 되어서, 그 칸의 덮어쓰기와 위치 바꾸기를 막고 0.1.5로 배포했습니다. 확인에 쓴 캡처는 `crates/lumix-lut/tests/fixtures/local/`(git 제외)에 `s1m2_fw15_before_camera_reorder.bin`, `s1m2_fw15_after_camera_reorder.bin`로 두었습니다.
- 사용자가 말한 "앱에서 깨져 보이는 이름"은 아직 찾지 못했습니다. 저장된 이름 41칸은 바이트 수준에서 모두 정상이었습니다.
- 0.1.6(2026-11-23): 공개 사이트에서 S1II가 아닌 카메라의 ZIP을 없애고, 브라우저(앱 화면)가 VLOG 큐브와 카메라 어댑터로 STD 큐브와 ZIP을 직접 만들게 바꿨습니다(`docs/camera-std.md`). 0.1.5 이하 앱은 다른 카메라에서 다운로드와 카메라 등록이 안 되므로 바로 배포했습니다.
- 0.1.7(2026-11-24): 화면만 바뀐 업데이트입니다. 언어 버튼 옆에 업데이트 내역 창(`src/PatchNotesDialog.tsx`, 내용은 `src/patchNotes.ts`)을 넣고, 실험 표시를 NEW로 바꾸고, 현상 방법 기본값을 추천 현상으로 바꿨습니다. 서명 비밀번호는 키체인(`sosang-updater-key`)에서 읽었습니다.
- 0.1.8(2026-11-25): 화면만 바뀐 업데이트입니다. 현상 방법에서 중립을 빼고, 인화 미세 조정 게이지에 숫자 입력칸과 "중립 (0)" 버튼을 넣었습니다(`a7bb9c74`). `release:app -- --version 0.1.8 --platform all --deploy --github` 한 번으로 빌드·서명(키체인)·사이트·GitHub 배포를 마쳤습니다. 배포 직후 몇십 초 동안은 Cloudflare 가장자리마다 예전 파일이 섞여 나오므로, `latest.json`과 두 파일이 연속으로 같게 나올 때까지 확인했습니다.
- 0.1.9(2026-11-25): 현상 방법을 가로 버튼(추천 · 중립 · 제조사 기준)으로 바꾸고 중립이 인화 미세 조정을 모두 0으로 만들게 했습니다. 사이트에만 "앱 받기" 버튼과 앱 소개 창(`src/AppPromo.tsx`)을 넣었습니다.
- 0.1.10(2026-11-26): 필름 목록을 `/catalog/index.json`과 필름별 `/catalog/films/*.json`으로 나눠 읽고, 중립·제조사 기준 인화 LUT는 앱에서 만듭니다(`docs/catalog-split.md`). 이 앱은 서버에 나뉜 목록이 있어야 동작하므로 사이트를 먼저 배포했습니다. 카메라 메뉴에서 LUT 순서를 바꾼 뒤에도 앱의 위치 바꾸기가 됩니다. 저장할 때 꼬인 칸도 각자 보이던 LUT를 들고 제자리(link = 칸 번호)로 다시 쓰고, 다시 읽어 모든 칸을 비교합니다. S1II(펌웨어 1.5)에서 29↔34 맞바꾸기와 되돌리기로 확인했습니다.
- 0.1.11(2026-11-27): USB 테더가 없는 기종(L10)을 위해(2026-12-10 보강: L10 fw 1.2는 USB로도 목록 읽기와 쓰기가 됩니다. `docs/camera-lut-library.md`) SD 카드의 카메라 설정 파일(`AD_LUMIX/CAMSET/*.DAT`)에 LUT를 넣습니다(`src-tauri/src/card.rs`, `src/SdCardManager.tsx`). 이 파일은 USB로 읽는 설정 데이터에서 앞 12바이트 머리말만 빠진 것이고, L10은 목록 표 뒤에 칸마다 192바이트가 더 있어 그 188번째 바이트가 LUT 표시 켜기입니다. Windows에서는 드라이브 문자 `A:`~`Z:`에서 이 폴더를 찾는데, 실제 Windows에서는 확인하지 않았습니다. LUT 넣기의 기종 제한(STD 기종 일치, 실험적 쓰기 동의)을 없앴습니다. 새 명령은 `src-tauri/build.rs`와 `capabilities/default.json`에 함께 넣어야 앱에서 불립니다.
- 0.1.12(2026-11-29): 카메라를 연 뒤 실패한 명령의 오류에 기종과 펌웨어(`camera`)를 붙입니다(시리얼 제외). 앱은 이를 기억해 문의 양식에 채웁니다. 사이트와 앱의 LUT 저장은 `/api/download`로 세고 `npm run downloads`로 봅니다.
- 0.1.13(2026-12-01): S9(fw 1.4)·G9II(fw 2.3)·S5II(fw 3.2) 카드 설정 파일은 목록 항목이 0x02F5, LUT 항목이 0x0520이고 둘 다 첫 값이 0입니다. 해석 코드는 S1II·L10 번호를 먼저 찾고 없으면 이 번호를 찾습니다. 이 형식의 메뉴 선택 항목은 찾지 못해 지우기는 막혀 있습니다. USB로 읽은 데이터에서는 확인하지 못했습니다. 이 릴리스는 커밋되지 않은 다른 작업이 섞이지 않도록 따로 만든 worktree에서 빌드했습니다(`app-release/`는 복사, `node_modules`는 링크).
- 0.1.14(2026-12-08): 사진 보내기가 XMP를 JPG·WebP에 옮기고, 키보드 단축키 막대와 첫 방문 안내를 넣었습니다. `bundle.macOS.signingIdentity: "-"`로 앱 묶음 전체를 간이 서명해 `codesign --verify --deep --strict`를 통과합니다(공증은 아직이라 Gatekeeper는 '그래도 열기'를 요구). `.cube`는 `application/octet-stream`으로 저장합니다. 커밋하지 않은 다른 작업이 섞이지 않도록 worktree에서 `release:app -- --version 0.1.14 --platform all --deploy --github`로 배포했습니다.
- 0.1.15(2026-12-10): L10 fw 1.2를 `VERIFIED_FOR_WRITE`에 넣고, USB 모드에 LUMIX Lab이 있는 기종(L10, S9 등)은 LUMIX Lab으로 두라는 안내를 넣었습니다. 같은 날 웹에 배포된 Nikon 이미징 레시피·스튜디오 문구 정리·iPhone 화면 코드도 함께 들어갔습니다(ORWO 초안은 제외). worktree에서 `release:app -- --version 0.1.15 --platform all --deploy --github`로 배포했습니다.
- 0.1.17(2026-12-15): 설정 데이터의 제목·LUT 항목을 알려진 번호로 못 찾으면 모양(같은 길이의 LUT 기록만 담은 항목, 0부터 번호가 매겨진 제목 표)으로 찾습니다. 제목 항목 뒤의 항목별 블록이 0 또는 192바이트가 아니면 읽기만 하고 쓰지 않습니다(`read_only`). 읽기 실패에는 `reason`(고정 단어)이 붙고, 사용 통계와 Worker `usage` 표의 `reason` 열에 남습니다. 웹에 Sony 크리에이티브 룩 9종이 추가되었습니다(ORWO 제외). Windows 실기 확인은 하지 못했습니다.
- 0.1.18(2026-12-15): 후지 시뮬레이션 9종 수리본(밝기, 하늘, 피부)이 들어갔습니다. 사진 디코딩은 `createImageBitmap`의 `imageOrientation: 'from-image'`를 먼저 쓰고, Safari 17 이전 WebKit처럼 TypeError가 나면 옵션 없이 다시 읽습니다(macOS Ventura의 "Type error" 미리보기 실패). Windows 실기 확인은 하지 못했습니다.
- 0.1.19(2026-12-17): LUT 목록을 못 읽으면(`unknown_layout`) `lumix_lut::layout_shape`의 구조 숫자가 오류의 `shape`로 오고, 사용 통계와 Worker `usage` 표의 `shape` 열에 남습니다(`node scripts/usage-report.mjs --shapes`). 웹에는 Ricoh GR 룩, 필름/제조사 컬러 전환, ORWO XT 320, 새 샘플이 들어갔습니다. Windows 실기 확인은 하지 못했습니다.
- 1.0.0(2026-12-18): 첫 정식 버전. 버전 번호만 1.0.0으로 올렸고 기능은 0.1.19와 같습니다. 웹에는 레시피 화면의 FUJISTYLE 링크(앱에서는 `open_external`로 기본 브라우저)와 12월 새 소식 팝업이 들어갔습니다. Windows 실기 확인은 하지 못했습니다.
- 1.0.1(2026-12-18): S9 fw 2.0·2.1이 보낸 구조 숫자(`n41.l1.520.0_p0.41.780.h9bbc.0.0.39852.1_i2f5.0.39868`)대로, 제목 항목 앞에 4바이트가 붙어 780바이트 간격인 표를 `items_by_shape`가 찾고 읽기 전용으로 엽니다(`LONG_TITLE_LEAD`, 표시 스위치는 읽지 않음). 웹은 앱 받기 창에 스마트 앱 컨트롤 안내, 영어 라이브러리 탭 줄바꿈. 실기 S9 2.x와 Windows 확인은 하지 못했습니다.
- 1.0.2(2026-12-18): S9 fw 2.x(제목 항목 앞 4바이트)에 LUT 넣기를 엽니다(`SettingsBlob::addable`). 넣을 때 앞 4바이트는 그대로 두고, 192바이트 블록의 188번 표시 스위치만 켭니다. Reddit에서 받은 실제 S9 2.x 카드 파일(`tests/fixtures/local/s9_fw2x_reddit_camset01.dat`, 커밋하지 않음)로 시험했습니다. 지우기·이동은 S9에서 선택 항목 위치를 몰라 계속 막혀 있습니다. 실기 S9 2.x 쓰기 확인은 하지 못했습니다.
- 1.0.3(2026-12-21): 앱 쪽 변경 없음. 웹의 쉬운 모드 화면과 라이카 룩 13종을 앱 화면에도 넣으려고 낸 버전입니다(LUT·카탈로그는 원래 서버에서 받음).
- 1.0.4(2026-12-21): 앱 쪽 변경 없음. 앱 화면의 쉬운 모드에서 카메라로 바로 넣기(USB)와 S9·L10의 SD 카드 설정 파일 등록을 쓰게 하고, 스튜디오에서 카메라로 바로 넣기를 다운로드 위로 옮겼습니다(프런트엔드 변경).
- 1.0.5(2026-12-21): 앱 쪽 변경 없음. LUT 파일 이름을 전체 이름으로 바꾸고 소니·리코·라이카에 제조사명을 붙인 프런트엔드 변경을 앱에도 넣었습니다.
- 1.0.6(2026-12-22): 앱 쪽 변경 없음. LUT 강도, 미리보기 확대·마우스 미리보기, 사진 끌어 놓기, 제작 정보의 업데이트 확인 버튼, 휴대폰 배치 등 프런트엔드 변경을 앱에 넣었습니다.
- 1.0.7(2026-12-22): 앱 쪽 변경 없음. 미리보기 속도 개선(worker 재사용, BMP), 레시피 마우스 미리보기, 확대 미리보기 끌기 수정 등 프런트엔드 변경입니다.
- 1.0.8(2026-12-22): 앱 쪽 변경 없음. PC 쉬운 모드 첫 화면에서 스튜디오 카드를 왼쪽 열 아래로 옮긴 프런트엔드 변경입니다.
- 0.1.16(2026-12-12): 카메라를 찾지 못하면 `no_camera` 오류에 `seen`(`nothing`·`other`·`storage`)을 붙이고, 앱이 확인 목록과 SD 카드 버튼을 보여 줍니다. 사용 통계도 `seen`을 보내며, Worker는 첫 보고 때 `usage` 표에 `seen` 열을 추가합니다. macOS는 5초 안에 고를 카메라가 없으면 바로 끝내고, Panasonic 제조사 번호가 아닌 기기와 저장장치 모드 기기는 열지 않습니다. Windows는 이번에 실기 확인을 하지 못했습니다. 웹에 먼저 배포된 필름·인화지 즐겨찾기도 함께 들어갔습니다(Sony·ORWO 제외).
- 업데이트 주소 두 개(2026-12-25부터): 1.0.8까지는 `/app/latest.json`, 1.0.9부터는 `/app/v2/latest.json`을 읽습니다. 첫 번째는 **1.0.9에서 멈춥니다**. 순서: (1) RAW 작업이 없는 상태에서 `release:app -- --version 1.0.9 --bridge`, (2) 그 뒤 버전(1.1.0부터)은 `--bridge` 없이 배포하며 v2에만 올라갑니다. 1.1.0부터 맥은 macOS 13.3 이상이 필요하고, 1.0.9는 그보다 낮은 맥에서 설치 버튼 대신 안내를 보여 줍니다. 맥 앱 빌드 전에 `scripts/build-onnxruntime.sh`를 한 번 실행합니다(`vendor/`는 Git에 없으니 릴리스 worktree에는 링크를 겁니다).
- Windows AI 노이즈 제거(2026-12-25, 아직 배포하지 않음): 맥과 같은 모델을 Microsoft의 ONNX Runtime 1.24.4 DLL로 돌립니다.
  - **빌드:** `scripts/fetch-onnxruntime-windows.mjs`가 엔진과 Visual C++ 런타임 DLL 4개를 받아 해시를 확인하고 `vendor/onnxruntime-windows/`에 둡니다. `release:app`(맥에서 Windows용을 만들 때 포함)과 Windows의 `app:dev`·`app:build`가 알아서 실행합니다. Windows에서 `cargo`로 `src-tauri`를 바로 빌드하거나 테스트하려면 먼저 한 번 실행합니다. 묶는 목록은 `src-tauri/tauri.windows.conf.json`에 있습니다. 설치 파일은 6.2MB에서 10.9MB가 됩니다. 맥에서의 교차 빌드는 아직 해 보지 않았습니다.
  - **GPU:** Windows에 든 DirectML을 쓰고, 없거나 실패하면 CPU로 넘어갑니다. ONNX Runtime은 DirectML이 없으면 앱을 통째로 끝내므로 `has_directml()`이 먼저 확인합니다. 엔진 버전을 올리면 그 함수의 목록(지연 로드 함수)도 다시 확인합니다.
  - **자동 점검:** 앱을 켜고 처음 쓸 때 시험용 조각 하나를 GPU와 CPU로 각각 처리합니다(`choose()`). 결과가 다르거나(평균 0.5% 또는 한 점 10% 초과) GPU가 더 느리면 그 실행 동안 CPU를 씁니다. 드라이버가 오류 없이 틀린 그림을 내는 경우를 막으려는 것입니다. RTX 5060 Ti에서는 GPU 17ms, CPU 200ms, 차이 0.0005% 이하였고 약 0.4초가 더 걸립니다.
  - **확인한 것(RTX 5060 Ti, i7-14700KF):** 원본 크기 저장 GPU 약 2초, CPU 약 6.6초, 결과는 사실상 같음. DirectML 1.8.0으로도 GPU로 돌고, 깨진 DirectML에서는 CPU로 넘어갑니다. 엔진 DLL이 없으면 안내를 띄우고 사진은 그냥 엽니다.
  - **확인하지 못한 것:** AMD·Intel GPU, 실제 Windows 10, 맥 결과와의 비교. 처리 도중 실패와 틀린 결과는 흉내 낸 시험으로만 확인했습니다(도중 실패 시험은 `--ignored`, `SOSANG_MODEL` 필요).
  - 맥의 `open()`도 처음 열기에 실패한 뒤 다시 부르면 환경을 두 번 만들어 "only one environment is allowed per process"가 날 수 있습니다. Windows에서는 한 번만 만들게 고쳤고, 맥 코드는 그대로 두었습니다.

## 보류한 것

- **Wi-Fi 연결은 보류했습니다.**
  - S1II의 Wi-Fi 테더링은 Capture One용입니다. LUMIX Tether는 S1II를 유선 LAN으로만 지원합니다.
  - 실제로 LUMIX Tether도 Wi-Fi로는 S1II를 찾지 못했습니다.
  - 그래서 LUT는 USB로만 넣습니다.
- 다른 LUMIX 기종은 읽기만 열려 있습니다. 쓰기는 사용자가 실험적 쓰기에 동의할 때만 합니다(`VERIFIED_FOR_WRITE`에 없는 기종).
