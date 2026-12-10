"""Publish the Nikon Imaging Cloud recipes (colour only) as LUMIX Standard LUTs.

The cubes come from the NP3 converter in artifacts/np3-test (model fitted to NX Studio
renders plus a per-recipe correction measured in NX Studio). Names and creators follow
Nikon's public recipe list (imagingcloud.nikon.com/recipe/release, checked 2026-12-10).

Run from film-lab/:
    .venv/bin/python -m pipeline.import_nikon_recipes
"""
from __future__ import annotations

import hashlib
import json
import re
import shutil
from pathlib import Path

# Kept free of pipeline.common so it runs without the spektrafilm engine installed.
ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"


def save_json(path: Path, value) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False) + "\n")
    tmp.replace(path)

METHOD_ID = "nikon-recipe-std-v1"
CAMERA_ID = "S1II"
LAB = ROOT / "artifacts/np3-test/all"
OUT = PUBLIC / "nikon-recipes"
CREATORS = "shouryan01/Nikon Creators"
GRADING = "shouryan01/Color Grading"

# file stem -> (Nikon's recipe name, creator). Black-and-white recipes are left out on purpose.
RECIPES = {
    "24Look_24Frames": ("24Look", "24Frames"),
    "AirGreen_Gunji": ("Air Green", "Takumi Gunji"),
    "At Dusk_Woo": ("At Dusk", "Noise Woo"),
    "BleachBlue_Aparupa": ("Bleach Blue", "Aparupa Dey"),
    "BlueHour_Luna": ("Blue Hour", "Luna"),
    "BlueM_LUIZCLAS": ("Blue Mood", "LUIZCLAS"),
    "Bluegrain_jyota": ("Bluegrain", "jyota tomonori"),
    "BohoLook_EmilieH": ("Boho Look", "Emilie Hill"),
    "CINENigRed_Fuji": ("Cinematic Night-Red", "Kazu Fujisawa"),
    "CRYSClear_Eisuke": ("Crystal Clear", "Eisuke Ishibashi"),
    "CafeCat_yw": ("Café Cat", "yomowasa"),
    "CallItLove_Faloo Mi": ("Call It Love", "Faloo Mi"),
    "CalmBreeze_Dondre": ("Calm Breeze", "Dondre Green"),
    "Catgrain_yw": ("Catgrain", "yomowasa"),
    "CineBias-BB": ("CineBias BleachBypass", "RED"),
    "CineBias-C": ("CineBias-C Crisp Teal Contrast", "RED"),
    "CineBias-CC": ("CineBias-CC Noir Vibes", "RED"),
    "CineBias-T": ("CineBias-T Cool Atmosphere", "RED"),
    "CineBias-TC": ("CineBias-TC Green Edge Experimental", "RED"),
    "CineBias-WC": ("CineBias WC Grit & Glow", "RED"),
    "CineBiasOffset": ("CineBiasOffset", "RED"),
    "CineBias_RED": ("CineBias", "RED"),
    "CineBlue_BrandonW": ("Cinematic Blue", "Brandon Woelfel"),
    "CineM_LUIZCLAS": ("Cine Mood", "LUIZCLAS"),
    "ClrPortrait_TSakai": ("Clear Portrait", "Takahiro Sakai"),
    "Coastal Glow_NM": ("Coastal Glow", "Najmuddin Muif"),
    "CloudyForest_Y2": ("Cloudy Forest", "Y2"),
    "ColorSplash_Gilmar": ("Color Splash", "Gilmar Smith"),
    "CozyAutumn_Leno": ("Cozy Autumn", "Leno Cainelli"),
    "Cyanora_EyesOfBelga": ("Cyanora", "Eyes Of Belga"),
    "DGFilmLook_DannyG": ("DG Film Look", "Danny Gevirtz"),
    "DawnHues_Leno": ("Dawn Hues", "Leno Cainelli"),
    "FadedBlue_Hinami": ("Faded Blue Film", "Kimura Hinami"),
    "Fern_IanHarland": ("Fern", "Ian Harland"),
    "FilmPop_Leno": ("Film Pop", "Leno Cainelli"),
    "Filmic_Fabio": ("Filmic", "Fabio Oliveira"),
    "GlowUp_Preston": ("Glow Up", "Preston Luke"),
    "Glow_IanHarland": ("Glow", "Ian Harland"),
    "GoldenBrownSiinapse": ("Golden Brown", "Siinapse"),
    "GoldenDusk_EmilieH": ("Golden Dusk", "Emilie Hill"),
    "GoldenHourGlow_DAnn": ("Golden Hour Glow", "D'Ann Boal"),
    "Golden_Grid_LKJ": ("Golden Grid", "Kyungjun Lee"),
    "Green Soul_Wong": ("Green Soul", "Wong"),
    "HKReminisce_Hiuman": ("HK Reminiscence", "Hiuman Lam"),
    "HT Harmony_HanaaT": ("HT Harmony", "Hanaa Turkistani"),
    "HazyMemories_Julia": ("Hazy Memories", "Julia Nimke"),
    "Heartwarming_YoheiS": ("Heartwarming", "Yohei Sawamura"),
    "Hidamari_Haruka": ("Hidamari Color", "Haruka Koharu"),
    "HoneyTale_MASAYA": ("Honey Tale", "MASAYA"),
    "Honey_IanHarland": ("Honey", "Ian Harland"),
    "IndoorHarmony_Julia": ("Indoor Harmony", "Julia Nimke"),
    "Japanesque_Arashida": ("Japanesque Film", "Taishi Arashida"),
    "Kota-Green_TAKASU": ("Kota-Green", "TAKASU TILE"),
    "MNightBlush_Preston": ("Midnight Blush", "Preston Luke"),
    "MOSS_Nagisa": ("MOSS", "Nagisa Ichikawa"),
    "MV Green Orange_Woo": ("Movie Green Orange", "Noise Woo"),
    "MatteBlueGray_tanco": ("Matte Blue Gray", "tanco"),
    "MoistureGn_HirokiN": ("Moisture Green", "Hiroki Nose"),
    "MoodyGr_BrittanyK": ("Moody Greens", "Brittany Eliza Kunkel"),
    "MoodyShadows_Gilmar": ("Moody Shadows", "Gilmar Smith"),
    "MovieG&O_InstantF": ("Movie Green Orange", "Instant Film Studio"),
    "Nature_Links": ("Nature", "Links"),
    "NeonGlow_BrandonW": ("Neon Glow", "Brandon Woelfel"),
    "NightsLike_Dondre": ("Nights Like This", "Dondre Green"),
    "PainterlyLight_DAnn": ("Painterly Light", "D'Ann Boal"),
    "Pale Tale_Yuri": ("Pale Tale", "Yuri"),
    "PastelNos_TSakai": ("Pastel Nostalgia", "Takahiro Sakai"),
    "Pastelpink_Yuki": ("Pastelpink Portrait", "Yuki Hirotani"),
    "PinkWater_HYEYA": ("Pink Watercolor", "HYEYA"),
    "PrimaryPop_Gilmar": ("Primary Pop", "Gilmar Smith"),
    "PurpleM_LUIZCLAS": ("Purple Mood", "LUIZCLAS"),
    "QUIET_Nagisa": ("QUIET", "Nagisa Ichikawa"),
    "RedM_LUIZCLAS": ("Red Mood", "LUIZCLAS"),
    "RoseOldFilm_hinano": ("Rose Old Film", "Fujikawa hinano"),
    "SetouchiBlue_Noci": ("Setouchi Blue", "Noci Kosho"),
    "ShadeFall_BrittanyK": ("Shades of Fall", "Brittany Eliza Kunkel"),
    "SkyMistFilm_hinano": ("Sky Mist Film", "Fujikawa hinano"),
    "Soft Vivid_Vijay": ("Soft Vivid", "Vijay Eesam"),
    "SoftFilm_Leno": ("Soft Film", "Leno Cainelli"),
    "SoftGlow_Harpreet": ("The SOFT GLOW AURA", "Harpreet Singh"),
    "SummerShine_Dondre": ("Summertime Shine", "Dondre Green"),
    "Summertime_Zerletti": ("Summertime", "Marcello Zerletti"),
    "SunkissedCool_Julia": ("Sunkissed Cool", "Julia Nimke"),
    "SunkissedWarm_Julia": ("Sunkissed Warmth", "Julia Nimke"),
    "SunlightHappy_DAnn": ("Sunlight & Happiness", "D'Ann Boal"),
    "SunsetFilm_JKBoy": ("Sunset Film Portrait", "Jatenipat Ketpradit (JKBoy)"),
    "SunsetGlow_Mikan": ("Sunset Glow", "Amanatsu Mikan"),
    "SunsetReset_Baek": ("Sunset Reset", "Baek Jaekwang"),
    "T&O_BrandonW": ("Teal & Orange", "Brandon Woelfel"),
    "TenderClear_FukaK": ("Tender Clear", "Fuka Kamata"),
    "TexturedDocmntry_MS": ("Textured Documentary", "MediaStorm"),
    "Turquoise_Blue_Yuki": ("Turquoise Blue", "Yuki Hirotani"),
    "VINTAGEFla_Fuji": ("Vintage Flash", "Kazu Fujisawa"),
    "VINTAGEPort_Fuji": ("Vintage Portrait", "Kazu Fujisawa"),
    "VINTAGE_FILM_Ludwig": ("VINTAGE FILM", "Ludwig Favre"),
    "Vibrant_Lamoureux": ("Vibrant 2383", "Francois Lamoureux"),
    "VintageA_BrittanyK": ("Vintage Autumn", "Brittany Eliza Kunkel"),
    "VintageM_TSakai": ("Vintage Mellow", "Takahiro Sakai"),
    "VintageTouch_Amy": ("Vintage Touch", "Amy Shore"),
    "VintageVibe_Preston": ("Vintage Vibes", "Preston Luke"),
    "VitalityFilm_Pmango": ("Vitality Film", "Peng Mango"),
    "Warm Street_Ben": ("Warm Street", "Ben"),
    "WarmDimLight_Luna": ("Warm-toned dim lighting", "Luna"),
    "WarmPortrait_Y2": ("Warm Portrait", "Y2"),
    "WarmtonedPtt_Wazika": ("Warm-toned Portrait", "Wazika"),
    "Winter Hues_Eeva": ("Winter Hues", "Eeva Makinen"),
    "Yuragi_Hinami": ("Yuragi", "Kimura Hinami"),
}
BLACK_AND_WHITE = {"BritFilmBW_Vincent", "EuroFilmBW_Vincent", "USAFilmBW_Vincent", "EmotionalB&W_Wazika", "CineAchromic"}

COLOURS = {"Bu": "Blue", "Gn": "Green", "Ye": "Yellow", "Cy": "Cyan", "Rd": "Red", "T": "Tungsten Color", "TealOr": "Teal&Orange"}


PICTURE_CONTROLS = [
    ("nikon_pc_rich_tone_portrait", "Rich Tone Portrait", "artifacts/np3-test/nxlab/rp/result/nikon_pc_rich_tone_portrait.cube"),
]


def grading_name(stem: str) -> str:
    """ClrMode_TealOr_01a -> Color Mode Teal&Orange 01a, Negative_YeCy_02a -> Negative Film Yellow&Cyan 02a."""
    if stem == "BleachBypass_01a":
        return "Bleach Bypass 01a"
    kind, colour, number = stem.split("_")
    parts = [COLOURS[colour]] if colour in COLOURS else [COLOURS[p] for p in re.findall(r"[A-Z][a-z]?", colour)]
    return f"{'Color Mode' if kind == 'ClrMode' else 'Negative Film'} {'&'.join(parts)} {number}"


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")


def main() -> None:
    index = json.loads((LAB / "index.json").read_text())["items"]
    cubes = {Path(item["file"]).stem: item for item in index if item["file"].startswith((CREATORS + "/", GRADING + "/"))}
    expected = set(RECIPES) | {Path(p).stem for p in (LAB / "src" / GRADING).glob("*.NP3")}
    missing = expected - set(cubes)
    unknown = set(cubes) - expected - BLACK_AND_WHITE
    if missing or unknown:
        raise SystemExit(f"missing cubes: {sorted(missing)}; unmapped recipes: {sorted(unknown)}")

    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    looks, ids = [], set()
    for stem in sorted(expected, key=lambda s: (s not in RECIPES, s.lower())):
        name, creator = RECIPES.get(stem) or (grading_name(stem), "Nikon")
        item = cubes[stem]
        source = (LAB / "src" / item["file"]).read_bytes()
        look_id = "nikon_recipe_" + slug(f"{name} {creator}")
        assert look_id not in ids, look_id
        ids.add(look_id)
        rows = [line for line in (LAB / item["cube"]).read_text().splitlines() if line and not line.startswith(("TITLE", "#"))]
        assert rows[0] == "LUT_3D_SIZE 33" and len(rows) == 1 + 33 ** 3, stem
        title = name if creator == "Nikon" else f"{name} by {creator}"
        text = "\n".join([f'TITLE "{title}"', "#LUMIXPHOTOSTYLE STD",
                          f"# Nikon Imaging Recipe: {title} (Nikon Flexible Color NP3)",
                          "# sosang NP3 converter: model fitted to NX Studio renders + per-recipe correction measured in NX Studio",
                          "# input: LUMIX Standard (sRGB-encoded); sharpening/clarity not included",
                          rows[0], "DOMAIN_MIN 0.0 0.0 0.0", "DOMAIN_MAX 1.0 1.0 1.0", *rows[1:]]) + "\n"
        path = OUT / f"{look_id}.cube"
        path.write_text(text)
        data = path.read_bytes()
        looks.append({
            "stock": {"id": look_id, "name": name, "type": "supplied", "stage": "digital", "brand": "Nikon",
                      "use": "nikon_recipe", "recommendedPrint": None, "sha256": digest(source), "creator": creator},
            "std": {"path": f"/nikon-recipes/{path.name}", "name": path.name, "bytes": len(data), "sha256": digest(data)},
            "sourceFile": Path(item["file"]).name, "sourceSha256": digest(source),
        })

    # Built-in Nikon Picture Controls, fitted from NX Studio chart renders (Standard vs the control);
    # see artifacts/np3-test/nxlab/rp. Listed first in the Nikon tab.
    for look_id, name, cube in PICTURE_CONTROLS:
        src = ROOT / cube
        path = OUT / f"{look_id}.cube"
        shutil.copyfile(src, path)
        data = path.read_bytes()
        looks.insert(0, {
            "stock": {"id": look_id, "name": name, "type": "supplied", "stage": "digital", "brand": "Nikon",
                      "use": "nikon_picture_control", "recommendedPrint": None, "sha256": digest(data), "creator": "Nikon"},
            "std": {"path": f"/nikon-recipes/{path.name}", "name": path.name, "bytes": len(data), "sha256": digest(data)},
            "sourceFile": "NX Studio Picture Control render", "sourceSha256": digest(data),
        })

    catalog_path = PUBLIC / "catalog.json"
    catalog = json.loads(catalog_path.read_text())
    catalog["nikonRecipes"] = {"methodId": METHOD_ID, "cameraId": CAMERA_ID, "looks": looks,
                               "source": "https://imagingcloud.nikon.com/recipe/release/",
                               "repository": "https://github.com/shouryan01/Nikon-Recipes",
                               "notice": "/licenses/NIKON_RECIPES_NOTICE.txt"}
    save_json(catalog_path, catalog)
    print(f"{len(looks)} Nikon recipes ->", OUT)


if __name__ == "__main__":
    main()
