// Static introduction pages for search engines and AI readers: about, LUMIX S9 and Fuji recipes in
// Korean and English, plus sitemap.xml, robots.txt, llms.txt and the structured data in index.html. The studio itself is drawn by JavaScript, so its HTML holds almost no text.
// Counts, film names and cameras come from public/catalog.json; tests/intro-pages.test.mjs fails
// when the committed files no longer match. Rewrite them with `npm run intro:pages`.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EXAMPLE_RECIPES } from '../src/recipe/presets.ts';

export const SITE = 'https://sosang.app';
const RELEASES = 'https://github.com/lee-juncheol/sosang/releases/tag/app';
const escape = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const json = value => JSON.stringify(value).replace(/</g, '\\u003c');
const keep = html => html.replace(/V-Log|F-64D/g, '<span class="keep">$&</span>'); // no line break at the hyphen
const plain = html => html.replace(/<\/(p|li|td|th|dt|dd)>/g, ' ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

export function introFacts(catalog) {
  const digital = Object.fromEntries(['suppliedFuji', 'nikonRecipes', 'sonyLooks', 'ricohLooks', 'leicaLooks', 'sosangLooks'].map(key => [key, catalog[key].looks]));
  const digitalCount = Object.values(digital).reduce((sum, looks) => sum + looks.length, 0);
  const films = Object.groupBy(catalog.films, film => film.brand);
  const cameras = use => catalog.cameraAdapters.models.filter(model => model.cameraUse === use).map(model => model.name.replace('LUMIX ', '').replace('DC-', ''));
  return {
    films: catalog.films.length, filmNames: Object.entries(films).map(([brand, list]) => [brand, list.map(film => film.name.replace(`${brand} `, ''))]),
    papers: catalog.papers.length, digital, digitalCount, looks: catalog.films.length + digitalCount, combinations: catalog.counts.ready + digitalCount,
    inCamera: cameras('in-camera'), postOnly: cameras('post-only'),
    recipes: EXAMPLE_RECIPES.length,
    sims: digital.suppliedFuji.map(look => look.stock.name.replace('FUJIFILM ', '')),
  };
}

const S9_MANUAL = { ko: 'https://eww.pavc.panasonic.co.jp/dscoi/DC-S9/html/DC-S9_DVQP3153_kor/0074.html', en: 'https://eww.pavc.panasonic.co.jp/dscoi/DC-S9/html/DC-S9_DVQP3138_eng/0074.html' };
/** Page topics; the address is /<locale>/<topic>/, and the introduction itself is /<locale>/. */
export const TOPICS = ['', 'lumix-s9-lut', 'fuji-recipe-lut'];
export const pagePath = (locale, topic) => `/${locale}/${topic ? `${topic}/` : ''}`;
/** Tab labels at the top of every page, in TOPICS order. */
const TABS = { ko: ['sosang 소개', 'S9 LUT', '후지 레시피 변환'], en: ['About', 'S9 LUTs', 'Fuji recipe LUTs'] };

// [file, Korean caption, English caption]. All are LUMIX S1II Standard photos through our own LUTs.
const PHOTOS = {
  '': ['/easy/img/std_orange_taxi__', ['주황색 택시', 'an orange taxi'], [['orig'], ['kodak_portra_400', 'Portra 400'], ['kodak_gold_200', 'Gold 200'], ['kodak_vision3_500t', 'Vision3 500T'], ['fuji_sim_classic_chrome', 'CLASSIC CHROME'], ['ricoh_gr_positive', 'RICOH Positive Film']]],
  'lumix-s9-lut': ['/easy/img/std_maple_colors__', ['단풍', 'autumn maple leaves'], [['orig'], ['kodak_portra_400', 'Portra 400'], ['kodak_ektar_100', 'Ektar 100'], ['kodak_gold_200', 'Gold 200'], ['kodak_ultramax_400', 'Ultramax 400'], ['fuji_sim_classic_neg', 'CLASSIC Neg']]],
  'fuji-recipe-lut': ['/intro/recipe_', ['교토의 강', 'a river in Kyoto'], [['orig'], ['kodachrome64', 'Kodachrome 64'], ['portra400v2', 'Kodak Portra 400 v2'], ['kodakgold200', 'Kodak Gold 200'], ['reggiessuperia', 'Reggie’s Superia'], ['pacificblues', 'Pacific Blues']]],
};

function features(locale, f) {
  return locale === 'ko'
    ? [`필름 ${f.films}종과 후지·니콘·라이카·소니·리코 색`, '찍는 대상으로 색을 고르는 쉬운 모드', '필름과 인화지를 조합하는 스튜디오', '샘플 사진이나 내 사진으로 원본과 비교', 'LUMIX Standard용·V-Log용 .cube 저장', '후지 레시피를 LUMIX LUT로 변환', 'LUMIX Lab 앱이나 SD 카드로 카메라에 넣기']
    : [`${f.films} film stocks plus Fujifilm, Nikon, Leica, Sony and Ricoh looks`, 'Easy mode: pick a look by what you shoot', 'Studio: pair films with print papers', 'Compare with the original on sample photos or your own', 'Save .cube files for LUMIX Standard and V-Log', 'Convert Fujifilm recipes into LUMIX LUTs', 'Load into the camera with LUMIX Lab or an SD card'];
}

function copy(locale, topic, f) {
  const films = f.filmNames.map(([brand, names]) => `<tr><th scope="row">${escape(brand)}</th><td>${escape(names.join(', '))}</td></tr>`).join('');
  const n = key => f.digital[key].length;
  const list = items => `<ul>${items.map(item => `<li>${item}</li>`).join('')}</ul>`;
  const s9 = pagePath(locale, 'lumix-s9-lut'), recipes = pagePath(locale, 'fuji-recipe-lut'), manual = S9_MANUAL[locale];
  if (locale === 'ko') {
    const common = {
      other: 'English', photos: '같은 사진에 LUT를 입힌 모습', original: '원본 (LUMIX 표준)', alt: (what, name) => name ? `${what} 사진에 ${name} 색을 입힌 모습` : `${what} 사진 원본`,
      footer: 'sosang은 Panasonic, Fujifilm과 관계없는 개인 프로젝트예요. 필름과 카메라 이름은 각 회사의 상표예요.',
    };
    const formats = `<p><b>사진은 Standard용(STD)</b>을 받아요. 카메라의 사진 스타일을 ‘표준’에 맞춘 색이에요.</p><p><b>영상은 V-Log용(VLOG)</b>을 받아요. 카메라를 V-Log로 두고 찍을 때 쓰고, 필름 색에서 받을 수 있어요.</p>`;
    if (topic === 'lumix-s9-lut') return { ...common,
      title: 'LUMIX S9 LUT 무료 다운로드 — 필름 색감 실시간 LUT',
      description: `파나소닉 LUMIX S9에 넣는 필름 색감 LUT를 무료로 받으세요. Portra 400, Ektar 100 같은 필름 ${f.films}종과 후지 색을 S9 실시간 LUT용 .cube 파일로 받아요.`,
      heading: 'LUMIX S9에 넣는 무료 필름 LUT', open: 'S9용 색 고르기', href: '/#easy',
      lead: 'sosang은 Portra 400, Ektar 100 같은 필름 색과 후지 레시피를 파나소닉 LUMIX S9의 실시간 LUT용 .cube 파일로 만들어 주는 무료 웹 앱이에요.',
      note: '사진은 LUMIX S1II로 찍었어요.',
      sections: [
        ['download', 'S9 실시간 LUT용 .cube는 어디서 받나요?', `<p><a href="/#easy">쉬운 모드</a>에서 색을 고르고 카메라를 S9로 맞춘 뒤 파일을 받아요. 무료이고 회원 가입도 없어요.</p>`],
        ['looks', '어떤 색부터 써 보면 좋나요?', `<p>필름 색은 Portra 400, Ektar 100, Gold 200부터 비교해 보세요. 후지 색은 CLASSIC CHROME과 CLASSIC Neg가 있어요.</p><p>쉬운 모드에서 무엇을 찍는지 고르면 어울리는 색을 모아 보여 줘요. 샘플 사진이나 내 사진으로 원본과 비교할 수 있어요.</p>`],
        ['install', 'S9에는 어떻게 넣나요?', list(['<b>LUMIX Lab으로:</b> S9와 휴대폰을 블루투스로 연결해요. LUMIX Lab에 .cube 파일을 가져온 뒤 LUT 전송 화면에서 카메라로 보내요.', '<b>SD 카드로:</b> 카드를 열면 바로 보이는 곳에 .cube 파일을 복사해요. S9에서 MENU/SET → 사용자 → 이미지 품질 → LUT 라이브러리를 열고, 칸을 고른 뒤 로드로 불러와요.']) + `<p>S9에는 LUT를 39개까지 넣을 수 있어요. 카드가 FAT32라면 파일 이름을 영문·숫자 8자 이내로 줄여 주세요. <a href="${manual}">파나소닉 S9 설명서</a></p>`],
        ['use', '넣은 LUT로 어떻게 찍나요?', `<p>S9의 LUT 버튼을 누르고 색을 고르면 돼요. JPG로 찍어야 사진에 색이 남아요.</p>`],
        ['formats', 'V-Log와 Standard 중 무엇을 받나요?', formats],
        ['fuji', 'S9에서 후지 색을 낼 수 있나요?', `<p>네. 후지 필름 시뮬레이션 ${n('suppliedFuji')}가지를 바로 받거나, 좋아하는 <a href="${recipes}">후지 레시피를 LUT로 바꿔</a> S9에 넣어요. 후지 카메라의 색에 맞춘 근사치예요.</p>`],
      ] };
    if (topic === 'fuji-recipe-lut') return { ...common,
      title: '후지 레시피를 LUMIX LUT로 바꾸기 — 무료 변환',
      description: '후지 필름 시뮬레이션 레시피를 파나소닉 LUMIX용 .cube LUT로 무료로 바꾸세요. FUJISTYLE 링크나 레시피 설정 글을 붙여 넣으면 S9, S5II, S1II 등에 넣을 파일이 나와요.',
      heading: '후지 레시피를 LUMIX에서', open: '레시피 바꾸기', href: '/#recipes',
      lead: 'sosang은 후지 필름 시뮬레이션 레시피의 설정을 파나소닉 LUMIX의 Standard용 .cube LUT로 바꿔 주는 무료 웹 앱이에요.',
      note: '교토에서 LUMIX S1II로 찍은 사진에 Fuji X Weekly 레시피의 설정을 옮긴 LUT를 입혔어요.',
      sections: [
        ['how', '레시피를 어떻게 LUT로 바꾸나요?', `<ol><li><a href="/#recipes">후지 레시피</a>에서 ‘레시피 가져오기’를 눌러요.</li><li>FUJISTYLE 레시피 링크를 붙여 넣어요. Fuji X Weekly 같은 다른 곳의 레시피는 설정 글을 복사해 붙여 넣어요.</li><li>샘플 사진이나 내 사진으로 색을 보고 .cube 파일을 받아요.</li></ol><p>추천 레시피 ${f.recipes}가지나 필름 시뮬레이션 ${n('suppliedFuji')}가지에서 시작해 직접 만들 수도 있어요.</p>`],
        ['included', '어떤 설정이 LUT에 들어가나요?', `<p>필름 시뮬레이션, 하이라이트와 섀도우, 컬러, 다이내믹 레인지, 컬러 크롬 이펙트와 FX 블루, 화이트 밸런스가 들어가요.</p><p>그레인, 샤프니스, 노이즈 감소, 명료도, 노출 보정은 카메라에서 맞춰요.</p>`],
        ['match', '후지 카메라와 색이 똑같나요?', `<p>후지 카메라의 색에 맞춘 근사치예요. 카메라의 센서와 화이트 밸런스에 따라 조금 달라 보일 수 있어요.</p>`],
        ['cameras', '어떤 카메라에서 쓰나요?', `<p>LUMIX ${f.inCamera.join(', ')}에 넣어 써요. 사진 스타일은 ‘표준’에 맞춰요. <a href="${s9}">S9에 넣는 방법</a></p>`],
        ['free', '무료인가요?', `<p>네. 레시피 변환과 LUT 다운로드가 모두 무료이고, 회원 가입도 없어요.</p>`],
      ] };
    return { ...common,
      title: 'LUMIX 무료 필름 LUT — S9·S5II·S1II용 필름 색감 | sosang 소개',
      description: `파나소닉 LUMIX용 필름 색감 LUT를 무료로 받으세요. 필름 ${f.films}종과 후지·리코·니콘·소니·라이카 색을 내 사진으로 비교하고, S9·S5II·S1II·GH7 등에 넣을 .cube 파일로 받아요.`,
      heading: 'LUMIX로 찍는 사진에 필름 색을', open: '스튜디오 열기', href: '/#studio',
      lead: 'sosang은 파나소닉 LUMIX 카메라에 넣는 필름 색감 LUT를 만들어 .cube 파일로 받는 무료 웹 앱이에요. 색을 고르고 내 사진으로 미리 본 뒤 받아서, 카메라에 넣고 그 색으로 찍어요.',
      sections: [
        ['free', '무료인가요?', `<p>네. 모든 LUT와 Mac·Windows 앱이 무료예요. 회원 가입 없이 바로 받아요.</p>`],
        ['features', '무엇을 할 수 있나요?', list(features(locale, f).map(escape))],
        ['cameras', '어떤 카메라에서 되나요?', `<p>LUMIX ${f.inCamera.join(', ')}에 넣어 찍을 수 있어요. 필름 색은 기종마다 맞춘 파일로 받아요.</p><p>${f.postOnly.join(', ')}용 파일은 컴퓨터 편집 프로그램에서 써요. LUMIX의 Standard나 V-Log로 찍은 파일이라면 DaVinci Resolve나 Premiere Pro에서도 쓸 수 있어요.</p>`],
        ['looks', '어떤 색이 있나요?', `<p>색은 모두 ${f.looks}가지예요. 필름이 ${f.films}종, 카메라 회사의 색과 sosang 색감이 ${f.digitalCount}가지예요. 필름은 인화지까지 골라 조합할 수 있어서, 조합으로는 ${f.combinations}가지예요.</p><h3>필름 ${f.films}종</h3><table><tbody>${films}</tbody></table><h3>디지털 색감 ${f.digitalCount}가지</h3>${list([`후지 필름 시뮬레이션 ${n('suppliedFuji')}가지: ${escape(f.sims.join(', '))}`, `니콘 이미징 레시피와 픽처 컨트롤 ${n('nikonRecipes')}가지`, `라이카 룩 ${n('leicaLooks')}가지`, `소니 크리에이티브 룩 ${n('sonyLooks')}가지`, `리코 GR 이미지 컨트롤 ${n('ricohLooks')}가지`, `sosang 색감 ${n('sosangLooks')}가지`])}<p>다른 카메라 회사의 색은 원래 색에 맞춘 근사치예요.</p>`],
        ['formats', 'V-Log와 Standard 중 무엇을 받나요?', formats + '<p>둘 다 33×33×33 격자의 .cube 파일이에요.</p>'],
        ['install', '카메라에 어떻게 넣나요?', list(['<b>휴대폰으로:</b> LUMIX Lab 앱의 LUT 탭에서 받은 .cube 파일을 가져와 카메라로 전송해요.', '<b>SD 카드로:</b> 카드를 열면 바로 보이는 곳에 .cube 파일을 복사해요. 카메라의 MENU/SET → 사용자 → 이미지 품질 → LUT 라이브러리에서 칸을 고르고 불러와요.', '<b>sosang 앱으로:</b> 카메라를 USB로 연결하고 Mac이나 Windows에서 바로 넣어요. S1II와 L10에서 확인했어요.']) + `<p>넣은 뒤에는 사진 스타일 → 실시간 LUT에서 골라요. <a href="${s9}">S9에 넣는 방법</a></p>`],
        ['recipes', '후지 레시피도 쓸 수 있나요?', `<p>네. FUJISTYLE 링크나 레시피 설정 글을 붙여 넣으면 LUMIX Standard용 LUT로 바꿔요. <a href="${recipes}">후지 레시피를 LUT로 바꾸는 방법</a></p>`],
        ['app', '데스크톱 앱은 무엇이 다른가요?', `<p>USB로 카메라에 LUT를 넣고 지우고 순서를 바꿔요. SD 카드의 사진을 골라 보내고, 파나소닉 RAW에 LUT를 입혀 현상할 수도 있어요. Apple Silicon 맥(macOS 13.3 이상)과 64비트 Windows에서 써요. <a href="${RELEASES}">앱 받기</a></p>`],
      ] };
  }
  const common = {
    other: '한국어', photos: 'One photo, different LUTs', original: 'Original (LUMIX Standard)', alt: (what, name) => name ? `Photo of ${what} with the ${name} look` : `Photo of ${what}, original`,
    footer: 'sosang is an independent project and is not affiliated with Panasonic or Fujifilm. Film and camera names are trademarks of their owners.',
  };
  const formats = `<p><b>For photos, get the Standard (STD) file.</b> It is made for the camera’s Standard Photo Style.</p><p><b>For video, get the V-Log (VLOG) file.</b> Use it when you shoot in V-Log. It is available for the film looks.</p>`;
  if (topic === 'lumix-s9-lut') return { ...common,
    title: 'Free LUMIX S9 LUTs — film looks for Real Time LUT (.cube)',
    description: `Download free film LUTs for the Panasonic LUMIX S9. Get Portra 400, Ektar 100 and more of our ${f.films} film stocks, plus Fujifilm looks, as .cube files for in-camera Real Time LUT.`,
    heading: 'Free film LUTs for the LUMIX S9', open: 'Pick a look for your S9', href: '/#easy',
    lead: 'sosang is a free web app that creates film-look LUTs for the Panasonic LUMIX S9, including Portra 400, Ektar 100 and Fujifilm recipe conversions, downloadable as .cube files for in-camera Real Time LUT.',
    note: 'Shot on a LUMIX S1II.',
    sections: [
      ['download', 'Where can I download .cube files for S9 Real Time LUT?', `<p>Pick a look in <a href="/#easy">Easy mode</a>, choose the S9 as your camera and download the file. It’s free, with no account needed.</p>`],
      ['looks', 'Which looks should I try first?', `<p>For film color, compare Portra 400, Ektar 100 and Gold 200. For Fujifilm color, try CLASSIC CHROME and CLASSIC Neg.</p><p>Easy mode suggests looks for what you shoot, and you can compare each one with the original on sample photos or your own.</p>`],
      ['install', 'How do I load a LUT into the S9?', list(['<b>With LUMIX Lab:</b> connect the S9 to your phone by Bluetooth. Import the .cube file into LUMIX Lab, then send it to the camera from the LUT Transfer screen.', '<b>With an SD card:</b> copy the .cube file to the top level of the card. On the S9, open MENU/SET → Custom → Image Quality → LUT Library, pick a slot and choose Load.']) + `<p>The S9 holds up to 39 LUTs. On a FAT32 card, keep the file name to 8 letters and numbers. <a href="${manual}">Panasonic S9 manual</a></p>`],
      ['use', 'How do I shoot with it?', `<p>Press the LUT button on the S9 and pick the look. Shoot JPEG so the color is saved in the photo.</p>`],
      ['formats', 'Should I download V-Log or Standard?', formats],
      ['fuji', 'Can I get Fujifilm colors on the S9?', `<p>Yes. Download any of ${n('suppliedFuji')} Fujifilm film simulations, or <a href="${recipes}">turn a Fujifilm recipe into a LUT</a>. They are approximations of Fujifilm camera color.</p>`],
    ] };
  if (topic === 'fuji-recipe-lut') return { ...common,
    title: 'Convert Fujifilm recipes to LUMIX LUTs — free .cube converter',
    description: 'Turn Fujifilm film simulation recipes into free .cube LUTs for Panasonic LUMIX. Paste a FUJISTYLE link or the recipe settings and get a file for the S9, S5II, S1II and more.',
    heading: 'Fujifilm recipes on your LUMIX', open: 'Convert a recipe', href: '/#recipes',
    lead: 'sosang is a free web app that converts Fujifilm film simulation recipes into .cube LUTs for the Standard Photo Style on Panasonic LUMIX cameras.',
    note: 'Shot in Kyoto on a LUMIX S1II, with LUTs made from the settings of Fuji X Weekly recipes.',
    sections: [
      ['how', 'How do I turn a recipe into a LUT?', `<ol><li>Open <a href="/#recipes">Fuji recipes</a> and choose Import recipe.</li><li>Paste a FUJISTYLE recipe link. For Fuji X Weekly and other sites, copy and paste the settings text.</li><li>Check the color on a sample photo or your own, then download the .cube file.</li></ol><p>You can also start from ${f.recipes} featured recipes or ${n('suppliedFuji')} film simulations and make your own.</p>`],
      ['included', 'Which settings go into the LUT?', `<p>Film simulation, highlights and shadows, color, dynamic range, Color Chrome Effect and FX Blue, and white balance.</p><p>Set grain, sharpness, noise reduction, clarity and exposure compensation on the camera.</p>`],
      ['match', 'Does it match a Fujifilm camera exactly?', `<p>It is an approximation of Fujifilm camera color. Results can look slightly different depending on the sensor and white balance.</p>`],
      ['cameras', 'Which cameras does it work with?', `<p>Load it into the LUMIX ${f.inCamera.join(', ')} and use the Standard Photo Style. <a href="${s9}">How to load a LUT into the S9</a></p>`],
      ['free', 'Is it free?', `<p>Yes. Converting recipes and downloading LUTs are both free, with no account needed.</p>`],
    ] };
  return { ...common,
    title: 'Free film LUTs for Panasonic LUMIX S9, S5II, S1II | About sosang',
    description: `Free film-look LUTs for Panasonic LUMIX. Compare ${f.films} film stocks plus Fujifilm, Ricoh, Nikon, Sony and Leica looks on your own photo, then download .cube files for the S9, S5II, S1II, GH7 and more.`,
    heading: 'Film color for your LUMIX', open: 'Open the studio', href: '/#studio',
    lead: 'sosang is a free web app that makes film-look LUTs for Panasonic LUMIX cameras, downloadable as .cube files. Pick a look, preview it on your own photo, load it into the camera and shoot in that color.',
    sections: [
      ['free', 'Is it free?', `<p>Yes. Every LUT and the Mac and Windows app are free, with no account needed.</p>`],
      ['features', 'What can I do with it?', list(features(locale, f).map(escape))],
      ['cameras', 'Which cameras does it work with?', `<p>You can load the LUTs into the LUMIX ${f.inCamera.join(', ')}. Film looks come as a file matched to each model.</p><p>Files for the ${f.postOnly.join(', ')} are for editing software on a computer. You can also use the LUTs in DaVinci Resolve or Premiere Pro on files shot in LUMIX Standard or V-Log.</p>`],
      ['looks', 'Which looks are there?', `<p>There are ${f.looks} looks: ${f.films} film stocks and ${f.digitalCount} looks based on camera brands or made by sosang. Films can be paired with different print papers, which brings the total to ${f.combinations} combinations.</p><h3>${f.films} film stocks</h3><table><tbody>${films}</tbody></table><h3>${f.digitalCount} digital looks</h3>${list([`${n('suppliedFuji')} Fujifilm film simulations: ${escape(f.sims.join(', '))}`, `${n('nikonRecipes')} Nikon Imaging Recipes and Picture Controls`, `${n('leicaLooks')} Leica Looks`, `${n('sonyLooks')} Sony Creative Looks`, `${n('ricohLooks')} Ricoh GR Image Controls`, `${n('sosangLooks')} sosang looks`])}<p>Looks from other camera brands are approximations of the originals.</p>`],
      ['formats', 'Should I download V-Log or Standard?', formats + '<p>Both are .cube files with a 33×33×33 grid.</p>'],
      ['install', 'How do I load a LUT into the camera?', list(['<b>With your phone:</b> import the .cube file in the LUT tab of the LUMIX Lab app, then transfer it to the camera.', '<b>With an SD card:</b> copy the .cube file to the top level of the card, not into a folder. On the camera, open MENU/SET → Custom → Image Quality → LUT Library, pick a slot and load the file.', '<b>With the sosang app:</b> connect the camera by USB and add the LUT from a Mac or Windows PC. Confirmed on the S1II and L10.']) + `<p>Then choose it under Photo Style → Real Time LUT. <a href="${s9}">How to load a LUT into the S9</a></p>`],
      ['recipes', 'Can I use Fujifilm recipes on a LUMIX?', `<p>Yes. Paste a FUJISTYLE link or the recipe settings to get a LUT for LUMIX Standard. <a href="${recipes}">How to convert a Fujifilm recipe</a></p>`],
      ['app', 'What does the desktop app add?', `<p>It adds, deletes and reorders LUTs in the camera over USB. It also sends photos from an SD card and develops Panasonic RAW files with any LUT. It runs on Apple Silicon Macs (macOS 13.3 or later) and 64-bit Windows. <a href="${RELEASES}">Get the app</a></p>`],
    ] };
}

/** schema.org record of the app; no rating or review fields, because there are none. */
export function appData(facts) {
  return { '@type': 'SoftwareApplication', '@id': `${SITE}/#app`, name: 'sosang', url: `${SITE}/`, description: copy('en', '', facts).lead,
    applicationCategory: 'MultimediaApplication', operatingSystem: 'Web, macOS, Windows', inLanguage: ['ko', 'en'], isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, featureList: features('en', facts), image: `${SITE}/og.jpg` };
}
const HOME_DATA = /<script type="application\/ld\+json">.*?<\/script>/;
export const homeData = facts => `<script type="application/ld+json">${json({ '@context': 'https://schema.org', ...appData(facts) })}</script>`;

const STYLE = `@font-face{font-family:'SUIT Variable';src:url('/fonts/SUIT-Variable.woff2') format('woff2');font-weight:100 900;font-display:swap}@font-face{font-family:Manrope;src:url('/fonts/Manrope-Variable-latin.woff2') format('woff2');font-weight:200 800;font-display:swap}
*{box-sizing:border-box}html{color-scheme:dark;-webkit-text-size-adjust:100%}body{margin:0;background:#111214;color:#ececef;font:17px/1.75 'SUIT Variable',Manrope,sans-serif;word-break:keep-all;overflow-wrap:break-word;-webkit-font-smoothing:antialiased}html[lang=en] body{font-family:Manrope,sans-serif}
a{color:#9aff00;text-underline-offset:4px}a:focus-visible{outline:2px solid #9aff00;outline-offset:4px}header,main,footer{max-width:1080px;margin:auto;padding:0 24px}
header{display:flex;align-items:center;gap:0 28px;min-height:72px}nav{display:flex;gap:5px}header nav a{padding:0 14px;border-radius:6px;font-size:15px;color:#a3a4ad;white-space:nowrap}header nav a:hover{color:#ececef;background:#191a1d}header nav a[aria-current=page]{color:#9aff00;background:#9aff0012}header .lang{margin-left:auto;font-size:15px}header a{color:#ececef;text-decoration:none;display:flex;align-items:center;min-height:44px}.word{font-size:28px;font-weight:650;letter-spacing:-1.5px}.word i{font-style:normal;color:#9aff00}
h1{font-size:clamp(34px,6vw,60px);line-height:1.18;letter-spacing:-.035em;font-weight:650;margin:56px 0 20px;text-wrap:balance}.note{margin:16px 0 0;font-size:14px;color:#a3a4ad}.lead{max-width:680px;font-size:19px;color:#c8c9d0;margin:0 0 28px}.open{display:inline-flex;align-items:center;min-height:48px;padding:0 22px;border-radius:7px;background:#9aff00;color:#17210a;font-weight:650;text-decoration:none}
.gallery{margin:56px 0 72px}.photos{display:grid;grid-template-columns:repeat(3,1fr);gap:20px 12px;margin:0;padding:0;list-style:none}.photos img{display:block;width:100%;height:auto;border-radius:4px}.photos span{display:block;margin-top:8px;font-size:14px;color:#a3a4ad}
section{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:12px 48px;padding:36px 0;border-top:1px solid #303136}h2{font-size:22px;line-height:1.4;letter-spacing:-.02em;font-weight:600;margin:0;text-wrap:balance}h3{font-size:17px;font-weight:600;margin:28px 0 8px}p{margin:0 0 12px}section div>:last-child{margin-bottom:0}ul,ol{margin:0 0 12px;padding-left:20px}li+li{margin-top:8px}.photos li{margin:0}
table{border-collapse:collapse;width:100%;font-size:15px}th,td{text-align:left;vertical-align:top;padding:10px 0;border-top:1px solid #25262b}th{width:110px;padding-right:16px;font-weight:600}td{color:#c8c9d0}footer p{margin:0;padding:32px 0 56px;border-top:1px solid #303136;font-size:14px;color:#a3a4ad}.keep{white-space:nowrap}
@media(max-width:700px){header,main,footer{padding-left:20px;padding-right:20px}header{flex-wrap:wrap;padding-top:8px}header nav{order:1;width:100%;gap:2px}header nav a{flex:1;justify-content:center;padding:0 6px;font-size:14px}h1{margin-top:32px}.lead{font-size:17px}.gallery{margin:40px 0 48px}.photos{grid-template-columns:repeat(2,1fr)}section{grid-template-columns:minmax(0,1fr);padding:28px 0}th{width:88px}}`;

export function introPage(locale, topic, facts) {
  const c = copy(locale, topic, facts), url = SITE + pagePath(locale, topic), image = `${SITE}/og.jpg`;
  const data = { '@context': 'https://schema.org', '@graph': [appData(facts),
    { '@type': 'FAQPage', '@id': url, url, name: c.title, inLanguage: locale, about: { '@id': `${SITE}/#app` },
      mainEntity: c.sections.map(([, question, html]) => ({ '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: plain(html) } })) },
  ] };
  const other = locale === 'ko' ? 'en' : 'ko', ko = locale === 'ko';
  const [folder, subject, photos] = PHOTOS[topic];
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#111214">
<title>${escape(c.title)}</title>
<meta name="description" content="${escape(c.description)}">
<link rel="canonical" href="${url}">
<link rel="alternate" hreflang="ko" href="${SITE}${pagePath('ko', topic)}">
<link rel="alternate" hreflang="en" href="${SITE}${pagePath('en', topic)}">
<link rel="alternate" hreflang="x-default" href="${SITE}${pagePath('en', topic)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="sosang">
<meta property="og:locale" content="${ko ? 'ko_KR' : 'en_US'}">
<meta property="og:title" content="${escape(c.title)}">
<meta property="og:description" content="${escape(c.description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<style>${STYLE}</style>
<script type="application/ld+json">${json(data)}</script>
</head>
<body>
<header><a class="word" href="/" aria-label="sosang">sosang<i>.</i></a><nav aria-label="${ko ? '메뉴' : 'Menu'}">${TOPICS.map((t, i) => `<a href="${pagePath(locale, t)}"${t === topic ? ' aria-current="page"' : ''}>${TABS[locale][i]}</a>`).join('')}</nav><a class="lang" href="${pagePath(other, topic)}" lang="${other}" hreflang="${other}">${c.other}</a></header>
<main>
<h1>${escape(c.heading)}</h1>
<p class="lead">${keep(escape(c.lead))}</p>
<a class="open" href="${c.href}">${escape(c.open)}</a>
<div class="gallery"><ul class="photos" aria-label="${escape(c.photos)}">
${photos.map(([id, name], i) => `<li><img src="${folder}${id}.jpg" alt="${escape(c.alt(subject[ko ? 0 : 1], name))}" width="720" height="480"${i > 2 ? ' loading="lazy"' : ''}><span>${escape(name ?? c.original)}</span></li>`).join('\n')}
</ul>${c.note ? `<p class="note">${escape(c.note)}</p>` : ''}</div>
${c.sections.map(([id, question, html]) => `<section id="${id}"><h2>${keep(escape(question))}</h2><div>${keep(html)}</div></section>`).join('\n')}
</main>
<footer><p>${escape(c.footer)}</p></footer>
</body>
</html>
`;
}

function llmsText(f) {
  const page = (locale, topic) => { const c = copy(locale, topic, f); return `- [${c.title}](${SITE}${pagePath(locale, topic)}): ${c.description}`; };
  return `# sosang

> ${copy('en', '', f).lead}

sosang is free and needs no account. It is an independent project, not affiliated with Panasonic. The site is in Korean and English.

## Supported cameras

- In-camera Real Time LUT: Panasonic LUMIX ${f.inCamera.join(', ')}. L10 means the DC-L10; the older DMC-L10 is not supported.
- Editing software only: LUMIX ${f.postOnly.join(', ')}.
- The LUTs are made for LUMIX Standard and V-Log. In DaVinci Resolve or Premiere Pro, use them on files shot on a LUMIX in Standard or V-Log.

## Features

${features('en', f).map(item => `- ${item}`).join('\n')}
- ${f.looks} looks: ${f.films} film stocks and ${f.digitalCount} digital looks. Fujifilm recipes and looks from other camera brands are approximations.
- A free Mac and Windows app also adds LUTs to the camera over USB.

## Pages

- [sosang](${SITE}/): the web app, with Easy mode, Studio and Fuji recipes
${TOPICS.flatMap(topic => ['en', 'ko'].map(locale => page(locale, topic))).join('\n')}

## Questions these pages answer

${[...new Set(TOPICS.flatMap(topic => copy('en', topic, f).sections.map(([, question]) => question)))].map(question => `- ${question}`).join('\n')}
`;
}

/** Every generated file: path under public/ -> text. */
export function introFiles(catalog) {
  const facts = introFacts(catalog);
  const entries = TOPICS.flatMap(topic => {
    const alternates = [['ko', 'ko'], ['en', 'en'], ['x-default', 'en']].map(([lang, l]) => `<xhtml:link rel="alternate" hreflang="${lang}" href="${SITE}${pagePath(l, topic)}"/>`).join('');
    return ['ko', 'en'].map(l => `<url><loc>${SITE}${pagePath(l, topic)}</loc>${alternates}</url>`);
  });
  return {
    ...Object.fromEntries(TOPICS.flatMap(topic => ['ko', 'en'].map(l => [`${pagePath(l, topic).slice(1)}index.html`, introPage(l, topic, facts)]))),
    'sitemap.xml': `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
<url><loc>${SITE}/</loc></url>
${entries.join('\n')}
</urlset>
`,
    'robots.txt': `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`,
    'llms.txt': llmsText(facts),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const catalog = JSON.parse(await fs.readFile(path.join(root, 'public/catalog.json'), 'utf8'));
  for (const [name, text] of Object.entries(introFiles(catalog))) {
    const file = path.join(root, 'public', name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
    console.log(name, Buffer.byteLength(text));
  }
  const index = path.join(root, 'index.html'), html = await fs.readFile(index, 'utf8');
  if (!HOME_DATA.test(html)) throw new Error('index.html has no structured data to replace');
  await fs.writeFile(index, html.replace(HOME_DATA, () => homeData(introFacts(catalog))));
}
