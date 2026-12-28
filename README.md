# sosang

**한국어** · [English](#english)

**LUMIX 카메라에 넣는 필름 색감 LUT를 무료로 만들어 주는 웹 앱이에요.** 색을 고르고, 내 사진으로 미리 보고, `.cube` 파일로 받아 카메라에 넣으면 그 색으로 찍을 수 있어요. 회원 가입은 없어요.

### [sosang.app 열기](https://sosang.app/) · [Mac·Windows 앱 받기](https://github.com/lee-juncheol/sosang/releases/tag/app)

![같은 사진에 여섯 가지 색 비교](public/og.jpg)

<sub>같은 사진에 여러 색을 입힌 모습이에요 · One photo in different looks</sub>

## 할 수 있는 것

- **쉬운 모드**: 무엇을 찍는지 고르면 어울리는 색을 보여 주고, 카메라에 넣는 방법까지 차례로 안내해요.
- **스튜디오**: 필름 36종과 인화지·스캔 9종을 짝지어 보고, 색과 강도를 조절해요.
- **카메라 색**: 후지·니콘·소니·리코·라이카 색과 sosang이 만든 색감이 있어요.
- **후지 레시피 변환**: FUJISTYLE 링크나 레시피 설정을 붙여 넣으면 LUMIX용 LUT로 바꿔요.
- **내 사진으로 비교**: 사진은 브라우저 안에서만 처리하고 서버로 보내지 않아요.

후지 레시피와 다른 카메라 회사의 색은 비슷하게 맞춘 근사치예요.

## 지원 카메라

| 쓰는 곳 | 기종 |
|---|---|
| 카메라의 실시간 LUT | S1II, S1IIE, S1RII, S5II, S5IIX, S9, G9II, GH7, L10 (DC-L10) |
| 컴퓨터 편집 프로그램 | GH6 |

예전 DMC-L10은 지원하지 않아요.

- **사진**은 Standard용(STD) 파일을 받고, 카메라의 사진 스타일을 ‘표준’으로 두세요.
- **영상**은 V-Log용(VLOG) 파일을 받아요. 필름 색에서 받을 수 있어요.

카메라에 넣는 방법은 [LUMIX LUT 안내](https://sosang.app/ko/lumix-lut/)에 있어요.

## 데스크톱 앱

웹의 기능에 더해 이런 것을 할 수 있어요.

- USB로 연결한 LUMIX에 LUT를 바로 넣고, 지우고, 순서를 바꿔요. 쓰기 전에 카메라 설정을 백업해요.
- USB로 안 되는 기종은 SD 카드에 저장한 카메라 설정 파일에 LUT를 넣어요.
- 파나소닉 RAW와 DNG를 열어 LUT를 입히고 보정해 JPG나 WebP로 저장해요.

USB로 LUT를 넣는 기능은 S1II(펌웨어 1.5)와 L10(펌웨어 1.2)에서 확인했어요. 다른 기종은 실험 기능이에요. 자세한 내용은 [앱 받기 페이지](https://github.com/lee-juncheol/sosang/releases/tag/app)를 보세요.

## 문의

색이 이상하거나 카메라에 들어가지 않으면 [Issues](https://github.com/lee-juncheol/sosang/issues)에 카메라 기종과 펌웨어 버전을 함께 적어 주세요.

---

## English

**sosang is a free web app that makes film-look LUTs for Panasonic LUMIX cameras.** Pick a look, preview it on your own photo, download the `.cube` file, load it into the camera and shoot in that color. No account needed.

### [Open sosang.app](https://sosang.app/) · [Get the Mac / Windows app](https://github.com/lee-juncheol/sosang/releases/tag/app)

### What you can do

- **Easy mode**: choose what you shoot, see looks that suit it, and follow the steps to load one into the camera.
- **Studio**: pair 36 film stocks with 9 print papers and scans, then adjust color and strength.
- **Camera looks**: Fujifilm, Nikon, Sony, Ricoh and Leica looks, plus sosang's own.
- **Fuji recipe converter**: paste a FUJISTYLE link or the recipe settings and get a LUT for your LUMIX.
- **Compare on your own photo**: photos are processed in your browser and never uploaded.

Fujifilm recipes and looks from other camera brands are approximations.

### Supported cameras

| Where you use it | Models |
|---|---|
| In-camera Real Time LUT | S1II, S1IIE, S1RII, S5II, S5IIX, S9, G9II, GH7, L10 (DC-L10) |
| Editing software | GH6 |

The older DMC-L10 is not supported.

- **Photos**: download the Standard (STD) file and keep the camera's Photo Style on Standard.
- **Video**: download the V-Log (VLOG) file, available for the film looks.

See [how to load LUTs into a LUMIX](https://sosang.app/en/lumix-lut/).

### Desktop app

On top of what the website does, the app can:

- Add, delete and reorder LUTs on a LUMIX connected over USB. It backs up the camera's settings before every write.
- Add LUTs to the camera settings file on an SD card, for cameras that don't work over USB.
- Open Panasonic RAW and DNG files, apply a LUT, edit, and save as JPG or WebP.

Writing over USB is verified on the S1II (firmware 1.5) and L10 (firmware 1.2). Other models are experimental. Details are on the [download page](https://github.com/lee-juncheol/sosang/releases/tag/app).

### Questions

If a color looks wrong or a LUT won't load, open an [issue](https://github.com/lee-juncheol/sosang/issues) with your camera model and firmware version.

---

## 개발 · Development

```sh
npm install
npm run dev -- --port 4418
npm test
```

Node.js 22.12 or later. 색 변환 방식, 빌드, 배포는 [개발 문서](docs/development.md)에 있어요 (Korean).

## 자료와 권리 · Credits

- 필름 색 계산 · Film color engine: [spektrafilm](https://github.com/andreavolpato/spektrafilm)
- 카메라 입력 변환 · Camera input transform: [V-Log Alchemy](https://github.com/shenmintao/V-Log-Alchemy/tree/e51ba9a23458ff5c316f630b860eb0201139d126) (Apache-2.0). sosang이 일부를 다듬었어요 · modified by sosang.
- 코드는 [GPL-3.0](LICENSE)이에요. 샘플 사진에는 적용되지 않아요 · The code is GPL-3.0. The sample photos are not covered.

sosang은 개인 프로젝트이고 Panasonic, Fujifilm을 비롯한 카메라·필름 회사와 관계가 없어요. · sosang is an independent project, not affiliated with Panasonic, Fujifilm or any other camera or film maker.
