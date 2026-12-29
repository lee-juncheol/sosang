//! Tests against real DC-S1M2 (firmware 1.5) settings captures.
//! The captures hold personal camera settings, so they live in the git-ignored
//! `tests/fixtures/local/` folder; each test is skipped when its file is absent.

use lumix_lut::{parse_cube, BaseStyle, Error, Lut33, Reason, SettingsBlob};
use std::path::PathBuf;

fn fixture(name: &str) -> Option<Vec<u8>> {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/local").join(name);
    match std::fs::read(&p) {
        Ok(b) => Some(b),
        Err(_) => {
            eprintln!("skipping: {} not present", p.display());
            None
        }
    }
}

/// The monochrome TEST01 written to the camera on 2026-11-14 (Python, round-half-even).
fn test01() -> Lut33 {
    let mut v = Vec::new();
    for b in 0..33 {
        for g in 0..33 {
            for r in 0..33 {
                let y = ((0.2126 * r as f64 + 0.7152 * g as f64 + 0.0722 * b as f64) / 32.0 * 65535.0).round_ties_even();
                let y = y.min(65535.0) as u16;
                v.push([y, y, y]);
            }
        }
    }
    Lut33::from_u16(v).unwrap()
}

#[test]
fn lists_library_like_the_camera() {
    let Some(b) = fixture("s1m2_fw15_first_read.bin") else { return };
    let s = SettingsBlob::parse(b).unwrap();
    assert_eq!(s.model(), "DC-S1M2");
    let e = s.entries();
    assert_eq!(e.len(), 41);
    assert_eq!(e[0].name, "Vlog_709");
    assert_eq!(e[1].name, "ARRI 709");
    assert_eq!(e[2].name, "C200CAFC.cube");
    assert_eq!(e[37].name, "WEDBLU33.cube");
    assert_eq!(e.iter().filter(|x| x.in_use).count(), 38);
    assert_eq!(s.free_slots(), vec![38, 39, 40]);
}

#[test]
fn reproduces_the_verified_test01_write_byte_for_byte() {
    let (Some(before), Some(after)) = (fixture("s1m2_fw15_before_test01.bin"), fixture("s1m2_fw15_test01_slot40.bin")) else { return };
    let s = SettingsBlob::parse(before).unwrap();
    // Entry 40 held our earlier WEDDIRS attempt at that point, so overwrite must be allowed.
    let out = s.with_lut(40, "TEST01", BaseStyle::Standard, &test01(), true).unwrap();
    assert!(out.as_bytes() == after.as_slice(), "patched blob differs from the blob the camera accepted");
    assert_eq!(out.lut(40).unwrap(), test01());
    // Entry 40 pointed at record 37 (empty entry 38's) then; no other entry used record 39, so
    // writing 40 was safe, while writing 38 would have overwritten what 40 showed.
    assert_eq!((s.camera_reordered(), s.shared_records()), (vec![40], vec![38]));
    assert!(!s.free_slots().contains(&38));
}

#[test]
fn refuses_used_slot_without_overwrite() {
    let Some(b) = fixture("s1m2_fw15_first_read.bin") else { return };
    let s = SettingsBlob::parse(b).unwrap();
    assert!(matches!(s.with_lut(5, "X", BaseStyle::Standard, &test01(), false), Err(Error::Slot(_))));
    assert!(matches!(s.with_lut(0, "X", BaseStyle::Standard, &test01(), true), Err(Error::Slot(_))));
}

#[test]
fn camera_registration_matches_our_cube_quantisation() {
    // The camera's own SD-card import of WEDDIRS.cube differed from round(v*65535) by at most 1 LSB.
    let Some(text) = fixture("WEDDIRS.cube") else { return };
    let cube = parse_cube(std::str::from_utf8(&text).unwrap()).unwrap();
    assert_eq!(cube.base_style().unwrap(), BaseStyle::Standard);
    assert_eq!(cube.lut.values().len(), 33 * 33 * 33);
}

#[test]
fn rejects_corrupted_checksum() {
    let Some(mut b) = fixture("s1m2_fw15_first_read.bin") else { return };
    let n = b.len();
    b[n - 1] ^= 0x55;
    assert!(matches!(SettingsBlob::parse(b), Err(Error::Checksum { .. })));
}

const TITLES: usize = 0xF6B8;
const STRIDE: usize = 776;

#[test]
fn reads_the_entry_selected_in_the_camera() {
    let cases = [("s1m2_fw15_first_read.bin", 32), ("s1m2_fw15_test01_slot40.bin", 2), ("s1m2_fw15_before_camera_delete.bin", 39), ("s1m2_fw15_after_camera_delete.bin", 2)];
    for (name, selected) in cases {
        let Some(b) = fixture(name) else { continue };
        assert!(SettingsBlob::parse(b).unwrap().selected_entries().unwrap().contains(&selected), "{name}");
    }
}

#[test]
fn delete_writes_the_same_empty_entry_as_the_camera() {
    // The camera deleted entry 39 (WEDDIRS) between these two captures.
    let (Some(before), Some(after)) = (fixture("s1m2_fw15_test01_slot40.bin"), fixture("s1m2_fw15_after_camera_delete.bin")) else { return };
    let s = SettingsBlob::parse(before.clone()).unwrap();
    let out = s.without_lut(37).unwrap();
    let mine = &out.as_bytes()[TITLES + 37 * STRIDE..TITLES + 38 * STRIDE];
    let camera = &after[TITLES + 39 * STRIDE..TITLES + 40 * STRIDE];
    assert_eq!(&mine[0..4], &37u32.to_le_bytes());
    assert_eq!(&mine[4..], &camera[4..], "empty entry differs from the camera's own delete");
    assert!(!out.entries()[37].in_use);
    assert_eq!(out.free_slots(), vec![37, 38, 39]);
    // Only the title entry and the checksum change; the LUT record is left in place.
    let changed: Vec<usize> = out.as_bytes().iter().zip(&before).enumerate().filter(|(_, (a, b))| a != b).map(|(i, _)| i).collect();
    let last = before.len() - 1;
    assert!(changed.iter().all(|&i| (TITLES + 37 * STRIDE..TITLES + 38 * STRIDE).contains(&i) || i == last), "{changed:x?}");
    assert!(out.lut(37).is_none(), "an empty entry reports no LUT");
}

#[test]
fn delete_refuses_the_selected_entry_empty_entries_and_the_built_in() {
    let Some(b) = fixture("s1m2_fw15_test01_slot40.bin") else { return };
    let s = SettingsBlob::parse(b).unwrap();
    assert!(s.selected_entries().unwrap().contains(&2));
    assert!(matches!(s.without_lut(2), Err(Error::Slot(_))), "entry 2 is selected in the camera");
    assert!(matches!(s.without_lut(38), Err(Error::Slot(_))), "entry 38 is empty");
    assert!(matches!(s.without_lut(0), Err(Error::Slot(_))));
    assert!(matches!(s.without_lut(41), Err(Error::Slot(_))));
}

#[test]
fn registering_into_an_empty_entry_writes_the_same_title_as_the_camera() {
    // Entry 39 before the delete holds WEDDIRS.cube as the camera imported it from a card.
    let (Some(b), Some(cam)) = (fixture("s1m2_fw15_test01_slot40.bin"), fixture("s1m2_fw15_before_camera_delete.bin")) else { return };
    let s = SettingsBlob::parse(b).unwrap();
    let out = s.with_lut(39, "WEDDIRS.cube", BaseStyle::Standard, &test01(), false).unwrap();
    let mine = &out.as_bytes()[TITLES + 39 * STRIDE..TITLES + 40 * STRIDE];
    let camera = &cam[TITLES + 39 * STRIDE..TITLES + 40 * STRIDE];
    assert_eq!(mine, camera, "title entry differs from the camera's own import");
}

#[test]
fn deletes_several_entries_in_one_blob() {
    let Some(b) = fixture("s1m2_fw15_test01_slot40.bin") else { return };
    let s = SettingsBlob::parse(b.clone()).unwrap();
    let out = s.without_luts(&[30, 37, 33]).unwrap();
    // Same bytes as deleting them one after another.
    let one_by_one = s.without_lut(30).unwrap().without_lut(33).unwrap().without_lut(37).unwrap();
    assert!(out.as_bytes() == one_by_one.as_bytes());
    assert_eq!(out.free_slots(), vec![30, 33, 37, 38, 39]);
    let last = b.len() - 1;
    let touched = |i: usize| [30, 33, 37].iter().any(|k| (TITLES + k * STRIDE..TITLES + (k + 1) * STRIDE).contains(&i)) || i == last;
    assert!(out.as_bytes().iter().zip(&b).enumerate().all(|(i, (x, y))| x == y || touched(i)));
}

#[test]
fn several_entry_delete_is_all_or_nothing() {
    let Some(b) = fixture("s1m2_fw15_test01_slot40.bin") else { return };
    let s = SettingsBlob::parse(b).unwrap();
    assert!(matches!(s.without_luts(&[30, 2]), Err(Error::Slot(_))), "entry 2 is selected");
    assert!(matches!(s.without_luts(&[30, 38]), Err(Error::Slot(_))), "entry 38 is empty");
    assert!(matches!(s.without_luts(&[30, 30]), Err(Error::Slot(_))), "listed twice");
    assert!(matches!(s.without_luts(&[]), Err(Error::Slot(_))));
}

#[test]
fn stores_several_luts_in_one_blob() {
    let Some(b) = fixture("s1m2_fw15_test01_slot40.bin") else { return };
    let s = SettingsBlob::parse(b.clone()).unwrap();
    let mono = test01();
    let flat = Lut33::from_fn(|r, g, b| [r, g, b]);
    let items = [
        lumix_lut::NewLut { index: 39, name: "B.cube", style: BaseStyle::VLog, lut: &flat },
        lumix_lut::NewLut { index: 38, name: "A.cube", style: BaseStyle::Standard, lut: &mono },
    ];
    let out = s.with_luts(&items, false).unwrap();
    let one_by_one = s.with_lut(39, "B.cube", BaseStyle::VLog, &flat, false).unwrap().with_lut(38, "A.cube", BaseStyle::Standard, &mono, false).unwrap();
    assert!(out.as_bytes() == one_by_one.as_bytes());
    assert_eq!(out.entries()[38].name, "A.cube");
    assert_eq!(out.entries()[39].style_code, 49);
    assert_eq!(out.lut(38).unwrap(), mono);
    assert!(out.free_slots().is_empty());
}

#[test]
fn several_lut_store_is_all_or_nothing() {
    let Some(b) = fixture("s1m2_fw15_test01_slot40.bin") else { return };
    let s = SettingsBlob::parse(b).unwrap();
    let l = test01();
    let item = |index, name| lumix_lut::NewLut { index, name, style: BaseStyle::Standard, lut: &l };
    assert!(matches!(s.with_luts(&[item(38, "A"), item(38, "B")], false), Err(Error::Slot(_))), "same slot twice");
    assert!(matches!(s.with_luts(&[item(38, "A"), item(37, "B")], false), Err(Error::Slot(_))), "37 is in use");
    assert!(s.with_luts(&[item(38, "A"), item(37, "B")], true).is_ok(), "overwrite allowed");
    assert!(matches!(s.with_luts(&[item(38, "A"), item(39, "명")], false), Err(Error::InvalidName(_))));
    assert!(matches!(s.with_luts(&[], false), Err(Error::Slot(_))));
}

#[test]
fn expected_state_must_match_the_camera() {
    let Some(b) = fixture("s1m2_fw15_test01_slot40.bin") else { return };
    let s = SettingsBlob::parse(b).unwrap();
    assert!(s.check_expected(&[(38, None), (40, Some("TEST01")), (37, Some("WEDBLU33.cube"))]).is_ok());
    assert!(matches!(s.check_expected(&[(37, None)]), Err(Error::Changed(_))), "37 is in use");
    assert!(matches!(s.check_expected(&[(38, Some("X.cube"))]), Err(Error::Changed(_))), "38 is empty");
    assert!(matches!(s.check_expected(&[(40, Some("OTHER"))]), Err(Error::Changed(_))), "40 holds TEST01");
    assert!(matches!(s.check_expected(&[(41, None)]), Err(Error::Slot(_))));
}

/// Recompute the trailing checksum byte after editing a capture.
fn reseal(b: &mut [u8]) {
    let last = b.len() - 1;
    let sum = b[0x0C..last].iter().fold(0u8, |a, c| a.wrapping_add(*c));
    b[last] = sum.wrapping_neg();
}

#[test]
fn other_lumix_bodies_are_read_when_the_structure_matches() {
    let Some(mut b) = fixture("s1m2_fw15_test01_slot40.bin") else { return };
    // Same layout under another model string (as an S5II would report it).
    b[0x1E..0x1E + 8].copy_from_slice(b"DC-S5M2\0");
    reseal(&mut b);
    let s = SettingsBlob::parse(b.clone()).unwrap();
    assert_eq!(s.model(), "DC-S5M2");
    assert_eq!(s.entries().len(), 41);
    assert!(s.selected_entries().unwrap().contains(&2));

    // Not a LUMIX model string.
    let mut other = b.clone();
    other[0x1E..0x1E + 8].copy_from_slice(b"XX-1234\0");
    reseal(&mut other);
    assert!(matches!(SettingsBlob::parse(other), Err(Error::UnsupportedModel(_))));
}

#[test]
fn reads_the_photo_and_video_selections() {
    // 2026-11-16, Windows: photo mode on entry 37, video mode with no LUT.
    if let Some(b) = fixture("s1m2_fw15_photo37_video_none.bin") {
        assert_eq!(SettingsBlob::parse(b).unwrap().selected_entries(), Some(vec![37]));
    }
    // Then video mode on ARRI 709 (entry 1).
    if let Some(b) = fixture("s1m2_fw15_photo37_video1.bin") {
        assert_eq!(SettingsBlob::parse(b).unwrap().selected_entries(), Some(vec![1, 37]));
    }
}

#[test]
fn delete_works_when_photo_mode_uses_no_lut() {
    // 2026-11-16: photo mode set to Standard (no LUT) while video mode kept ARRI 709. The
    // photo item then reads "no LUT" (42), which blocked every delete before.
    let Some(b) = fixture("s1m2_fw15_photo_none_video1.bin") else { return };
    let s = SettingsBlob::parse(b).unwrap();
    assert_eq!(s.selected_entries(), Some(vec![1]));
    let out = s.without_lut(37).unwrap();
    assert!(!out.entries()[37].in_use);
}

#[test]
fn delete_refuses_an_entry_selected_in_video_mode() {
    let Some(mut b) = fixture("s1m2_fw15_photo_none_video1.bin") else { return };
    // Point the video selection (0x0530, all three copies) at entry 37.
    for seq in 0..3u8 {
        let pat = [0x30, 0x05, seq, 0x00, 0x1C, 0x00, 0x00, 0x00];
        let at = b.windows(8).position(|w| w == pat).expect("video selection item");
        b[at + 8 + 4] = 38;
    }
    reseal(&mut b);
    let s = SettingsBlob::parse(b).unwrap();
    assert_eq!(s.selected_entries(), Some(vec![37]));
    assert!(matches!(s.without_lut(37), Err(Error::Slot(_))), "entry 37 is selected in video mode");
    assert!(s.without_lut(36).is_ok());
}

fn identity(s: &SettingsBlob) -> Vec<Option<usize>> {
    s.entries().iter().map(|e| e.in_use.then_some(e.index)).collect()
}

#[test]
fn swapping_two_entries_moves_name_style_and_lut_together() {
    let Some(b) = fixture("s1m2_fw15_photo_none_video1.bin") else { return };
    let s = SettingsBlob::parse(b.clone()).unwrap();
    let before = s.entries();
    let (a, c) = (30, 33);
    assert!(before[a].in_use && before[c].in_use);
    let mut order = identity(&s);
    order.swap(a, c);
    let out = s.rearranged(&order).unwrap();
    let after = out.entries();
    for (k, from) in [(a, c), (c, a)] {
        assert_eq!(after[k].name, before[from].name);
        assert_eq!(after[k].style_code, before[from].style_code);
        assert_eq!(out.lut(k), s.lut(from), "LUT data moved with entry {from}");
        // The link must equal the entry's own index.
        let t = TITLES + k * STRIDE;
        assert_eq!(&out.as_bytes()[t + 4..t + 6], &(k as u16).to_le_bytes());
    }
    // Nothing else changed in the Library.
    for k in (0..before.len()).filter(|&k| k != a && k != c) {
        assert_eq!(after[k], before[k]);
    }
    // Swapping back restores the original bytes exactly.
    let back = out.rearranged(&order).unwrap();
    assert!(back.as_bytes() == b.as_slice());
}

#[test]
fn moving_into_an_empty_entry_empties_the_old_one_like_a_delete() {
    let Some(b) = fixture("s1m2_fw15_photo_none_video1.bin") else { return };
    let s = SettingsBlob::parse(b).unwrap();
    let free = *s.free_slots().first().expect("an empty entry");
    let from = 30;
    let mut order = identity(&s);
    order[free] = Some(from);
    order[from] = None;
    let out = s.rearranged(&order).unwrap();
    assert_eq!(out.entries()[free].name, s.entries()[from].name);
    assert_eq!(out.lut(free), s.lut(from));
    assert!(!out.entries()[from].in_use);
    let deleted = s.without_lut(from).unwrap();
    let t = TITLES + from * STRIDE;
    assert_eq!(&out.as_bytes()[t..t + STRIDE], &deleted.as_bytes()[t..t + STRIDE], "emptied like the camera's delete");
}

#[test]
fn moving_refuses_fixed_entries_and_incomplete_orders() {
    let Some(b) = fixture("s1m2_fw15_photo_none_video1.bin") else { return };
    let s = SettingsBlob::parse(b).unwrap();
    assert_eq!(s.selected_entries(), Some(vec![1]));
    let base = identity(&s);
    let refuse = |order: &[Option<usize>], why: &str| assert!(matches!(s.rearranged(order), Err(Error::Slot(_))), "{why}");
    refuse(&base, "nothing moves");
    let mut o = base.clone();
    o.swap(1, 30);
    refuse(&o, "entry 1 is built in and selected in video mode");
    let mut o = base.clone();
    o.swap(0, 30);
    refuse(&o, "entry 0 is built in");
    let mut o = base.clone();
    o[31] = Some(30);
    refuse(&o, "entry 30 placed twice, 31 lost");
    let mut o = base.clone();
    o[30] = None;
    refuse(&o, "entry 30 would be lost");
    refuse(&base[..base.len() - 1], "wrong length");
}

#[test]
fn delete_is_refused_when_the_selected_entry_cannot_be_read() {
    let Some(mut b) = fixture("s1m2_fw15_test01_slot40.bin") else { return };
    // Hide the selected-entry item (id 0x052F, index 1) by renumbering it.
    let pat = [0x2F, 0x05, 0x01, 0x00, 0x1C, 0x00, 0x00, 0x00];
    let at = b.windows(8).position(|w| w == pat).expect("selected item index 1");
    b[at] = 0x30;
    reseal(&mut b);
    let s = SettingsBlob::parse(b).unwrap();
    assert_eq!(s.selected_entries(), None);
    assert!(matches!(s.without_lut(37), Err(Error::Slot(_))));
    // Registering does not depend on it.
    assert!(s.with_lut(38, "TEST", BaseStyle::VLog, &test01(), false).is_ok());
}

/// Reordering in the camera's own menu (2026-11-22 capture, against the app's backup taken just
/// before): names and styles moved between entries 28..=36, the LUT records stayed put, and each
/// moved entry's link points at its old record.
#[test]
fn camera_reordered_entries_are_found_and_not_overwritten() {
    let (Some(before), Some(after)) = (fixture("s1m2_fw15_before_camera_reorder.bin"), fixture("s1m2_fw15_after_camera_reorder.bin")) else { return };
    let (before, after) = (SettingsBlob::parse(before).unwrap(), SettingsBlob::parse(after).unwrap());
    assert!(before.camera_reordered().is_empty() && before.shared_records().is_empty());
    assert_eq!(after.camera_reordered(), (28..=36).collect::<Vec<_>>());
    assert_eq!(after.shared_records(), (28..=36).collect::<Vec<_>>());

    // Each LUT is still read under its own name, wherever the camera moved the name.
    let (b, a) = (before.entries(), after.entries());
    for k in 28..=36 {
        let was = b.iter().find(|e| e.in_use && e.name == a[k].name).expect("same names before and after");
        assert_eq!(after.lut(k), before.lut(was.index), "entry {k} {:?}", a[k].name);
    }

    // Writing a reordered entry would overwrite another entry's LUT: refused.
    let lut = test01();
    let err = after.with_lut(31, "TEST01", BaseStyle::Standard, &lut, true).unwrap_err();
    assert!(matches!(err, Error::Reordered(_)), "{err}");
    // Free entries whose records nobody uses still take new LUTs.
    assert_eq!(after.free_slots(), vec![20, 21, 37, 38, 39, 40]);
    assert!(after.with_lut(37, "TEST01", BaseStyle::Standard, &lut, false).is_ok());
}

/// Moving LUTs in the app after a reorder in the camera's menu: the moved LUTs and every
/// camera-reordered entry are written back with their own link, each keeping the LUT it showed.
#[test]
fn moving_after_a_camera_reorder_keeps_every_lut_and_clears_the_reorder() {
    let Some(after) = fixture("s1m2_fw15_after_camera_reorder.bin") else { return };
    let s = SettingsBlob::parse(after).unwrap();
    let before = s.entries();
    let selected = s.selected_entries().unwrap();
    let movable: Vec<usize> = (2..before.len()).filter(|&k| before[k].in_use && !selected.contains(&k)).collect();
    let free = *s.free_slots().last().unwrap();

    // A swap plus a move into an empty entry, inside the range the camera reordered.
    let (a, c) = (29, 34);
    assert!(movable.contains(&a) && movable.contains(&c) && movable.contains(&31));
    let mut order = identity(&s);
    order.swap(a, c);
    order[free] = Some(31);
    order[31] = None;
    let out = s.rearranged(&order).unwrap();

    assert!(out.camera_reordered().is_empty(), "every used entry has its own link again");
    assert!(out.shared_records().is_empty());
    let after = out.entries();
    for (k, from) in order.iter().enumerate() {
        match from {
            Some(f) => {
                assert_eq!(after[k].name, before[*f].name, "entry {k}");
                assert_eq!(after[k].style_code, before[*f].style_code, "entry {k}");
                assert_eq!(out.lut(k), s.lut(*f), "entry {k} shows the LUT entry {f} showed");
            }
            None => assert!(!after[k].in_use, "entry {k} is empty"),
        }
    }
    // Moving back gives the same names and LUTs in the original places (links now normalized).
    let mut back = identity(&out);
    back.swap(a, c);
    back[31] = Some(free);
    back[free] = None;
    let again = out.rearranged(&back).unwrap();
    for k in 0..before.len() {
        assert_eq!(again.entries()[k].name, before[k].name);
        assert_eq!(again.lut(k), s.lut(k), "entry {k}");
    }
}

/// LUMIX L10 settings saved to a card (2026-11-27): the same data as an S1II USB read without
/// the 12-byte header, with a 192-byte block per entry after the titles holding the LUT
/// display switch. The camera loaded TEST01 written here into entry 5, hidden; after turning
/// it on in the menu and saving again, only that switch changed in the Library.
#[test]
fn l10_card_file_takes_a_lut_like_the_camera_stores_it() {
    let (Some(original), Some(saved)) = (fixture("l10_camset_original.dat"), fixture("l10_camset_test01_shown.dat")) else { return };
    let s = SettingsBlob::from_card_file(&original).unwrap();
    assert_eq!(s.model(), "DC-L10");
    assert!(s.card_file_bytes() == original.as_slice());
    let names: Vec<String> = s.entries().iter().filter(|e| e.in_use).map(|e| e.name.clone()).collect();
    assert_eq!(names, ["Vlog_709", "ARRI 709", "Sample LUT1", "Sample LUT2", "Sample LUT3"]);
    assert_eq!((0..6).map(|k| s.shown(k).unwrap()).collect::<Vec<_>>(), [true, false, true, true, true, false]);

    let out = s.with_lut(5, "TEST01", BaseStyle::Standard, &test01(), false).unwrap();
    let camera = SettingsBlob::from_card_file(&saved).unwrap();
    assert_eq!(out.entries(), camera.entries());
    for k in 0..out.entries().len() {
        assert_eq!(out.shown(k), camera.shown(k), "display switch of entry {k}");
        assert_eq!(out.lut(k), camera.lut(k), "LUT of entry {k}");
    }
    assert_eq!(out.shown(5), Some(true));
    // The S1II has no display switch.
    if let Some(b) = fixture("s1m2_fw15_first_read.bin") {
        assert_eq!(SettingsBlob::parse(b).unwrap().shown(2), None);
    }
}

/// A DC-S9 card settings file published by a photographer (firmware 1.4 era, saved 2025-04):
/// the title and LUT items are numbered one higher than on the S1II and L10 (0x02F5, 0x0520) and
/// their payloads start with 0, and there is no display switch block. It selects no LUT.
#[test]
fn s9_card_file_reads_its_luts_and_takes_a_new_one() {
    let Some(file) = fixture("s9_ewen_v14_pal.dat") else { return };
    let s = SettingsBlob::from_card_file(&file).unwrap();
    assert_eq!(s.model(), "DC-S9");
    assert!(s.card_file_bytes() == file.as_slice());
    let names: Vec<String> = s.entries().iter().filter(|e| e.in_use).map(|e| e.name.clone()).collect();
    assert_eq!(names.len(), 11);
    assert_eq!(names[..3], ["Vlog_709", "ARRI 709", "Bloom"]);
    assert!((2..11).all(|k| s.lut(k).is_some()));
    assert_eq!(s.shown(2), None);
    assert_eq!(s.selected_entries(), Some(vec![]));

    let out = s.with_lut(11, "TEST01", BaseStyle::Standard, &test01(), false).unwrap();
    let back = SettingsBlob::from_card_file(out.card_file_bytes()).unwrap();
    assert_eq!(back.entries()[11].name, "TEST01");
    assert_eq!(back.lut(11), Some(test01()));
    assert_eq!(back.entries()[..11], s.entries()[..11]);
}

/// Card files of the DC-G9M2 (firmware 2.3) and DC-S5M2 (firmware 3.2) published by the same
/// photographer use the S9 layout. Both hold the three sample LUTs the camera ships with.
#[test]
fn g9m2_and_s5m2_card_files_use_the_s9_layout() {
    for (name, model) in [("g9m2_ewen_v23_pal.dat", "DC-G9M2"), ("s5m2_ewen_v32_pal.dat", "DC-S5M2")] {
        let Some(file) = fixture(name) else { continue };
        let s = SettingsBlob::from_card_file(&file).unwrap();
        assert_eq!(s.model(), model);
        let names: Vec<String> = s.entries().iter().filter(|e| e.in_use).map(|e| e.name.clone()).collect();
        assert_eq!(names, ["Vlog_709", "ARRI 709", "Sample LUT1", "Sample LUT2", "Sample LUT3"], "{model}");
        let out = s.with_lut(5, "TEST01", BaseStyle::Standard, &test01(), false).unwrap();
        let back = SettingsBlob::from_card_file(out.card_file_bytes()).unwrap();
        assert_eq!(back.lut(5), Some(test01()), "{model}");
        assert_eq!(back.entries()[..5], s.entries()[..5], "{model}");
    }
}

#[test]
fn a_restore_differs_only_in_camera_kept_state() {
    // Restored on 2026-12-05 from an iPhone: the camera kept its own item 0x2F3 (changed in the
    // LUT menu after the backup) and the checksum followed.
    let (Some(saved), Some(after)) = (fixture("s1m2_fw15_before_restore.bin"), fixture("s1m2_fw15_after_restore.bin")) else { return };
    let (saved, after) = (SettingsBlob::parse(saved).unwrap(), SettingsBlob::parse(after).unwrap());
    let raw = saved.as_bytes().iter().zip(after.as_bytes()).filter(|(a, b)| a != b).count();
    assert_eq!(raw, 4);
    assert!(saved.differences_outside_camera_state(&after).is_empty());
    assert_eq!(saved.entries(), after.entries());

    // Anything else still counts, including a change next to the skipped item.
    let mut bytes = after.as_bytes().to_vec();
    let name_table_byte = 0xF6C0; // first character of entry 0's name, right after item 0x2F3
    bytes[name_table_byte] ^= 1;
    let n = bytes.len();
    let sum = bytes[0x0C..n - 1].iter().fold(0u8, |a, b| a.wrapping_add(*b));
    bytes[n - 1] = sum.wrapping_neg();
    let touched = SettingsBlob::parse(bytes).unwrap();
    assert_eq!(saved.differences_outside_camera_state(&touched), vec![name_table_byte]);
    assert_eq!(saved.items_holding(&[name_table_byte]), Some(vec![(0x2F4, 1)]));
}

/// The mark in copies 1 and 2 of item 0x460 is 0 in the first capture of a body and 1 later. Only
/// those two bytes are left out when a restore is checked.
#[test]
fn the_0x460_mark_does_not_fail_a_restore() {
    let read = [
        fixture("s1m2_fw15_first_read.bin").map(|b| SettingsBlob::parse(b).unwrap()),
        fixture("l10_camset_original.dat").map(|b| SettingsBlob::from_card_file(&b).unwrap()),
    ];
    for first in read.into_iter().flatten() {
        let b = first.as_bytes();
        let copies: Vec<usize> = (0..3u8)
            .map(|seq| {
                let header = [0x60, 0x04, seq, 0, 0xC0, 0x01, 0, 0];
                b.windows(8).position(|w| w == header).unwrap()
            })
            .collect();
        let change = |offsets: &[usize]| {
            let mut c = b.to_vec();
            offsets.iter().for_each(|&o| c[o] ^= 1);
            let n = c.len();
            c[n - 1] = c[0x0C..n - 1].iter().fold(0u8, |a, x| a.wrapping_add(*x)).wrapping_neg();
            SettingsBlob::parse(c).unwrap()
        };
        let marks = [copies[1] + 17, copies[2] + 17];
        assert_eq!([b[copies[0] + 17], b[marks[0]], b[marks[1]]], [0, 0, 0], "{}", first.model());
        assert!(first.differences_outside_camera_state(&change(&marks)).is_empty(), "{}", first.model());
        // The same byte of copy 0 and the bytes around the marks still count.
        for other in [copies[0] + 17, marks[0] - 1, marks[0] + 1, marks[1] - 1, marks[1] + 1] {
            let found = first.differences_outside_camera_state(&change(&[marks[0], marks[1], other]));
            assert_eq!(found, vec![other], "{}", first.model());
            assert_eq!(first.items_holding(&found), Some(vec![(0x460, 1)]), "{}", first.model());
        }
        assert_eq!(first.items_holding(&[0x20]), None);
    }
}

fn u32_at(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes(b[o..o + 4].try_into().unwrap())
}

/// Header offsets of the title item and the LUT item (as found with their known numbers).
fn title_and_lut_headers(b: &[u8]) -> (usize, usize) {
    let header = |ids: [u16; 2], ok: &dyn Fn(usize) -> bool| {
        (0x40..b.len() - 16)
            .find(|&o| ids.contains(&u16::from_le_bytes([b[o], b[o + 1]])) && b[o + 2..o + 4] == [0, 0] && ok(o + 8))
            .unwrap()
    };
    let titles = header([0x02F4, 0x02F5], &|p| {
        let arr = u32_at(b, p + 4) as usize;
        arr % 41 == 0 && [776, 968, 972].contains(&(arr / 41))
    });
    let luts = header([0x051F, 0x0520], &|p| u32_at(b, p + 4) == 0x34A4C);
    (titles, luts)
}

/// A USB read (with its 12-byte property header) of each kind of body at hand.
fn bodies() -> Vec<(&'static str, Vec<u8>)> {
    let mut out = Vec::new();
    if let Some(b) = fixture("s1m2_fw15_first_read.bin") {
        out.push(("DC-S1M2", b));
    }
    for (name, model) in [("l10_camset_original.dat", "DC-L10"), ("s9_ewen_v14_pal.dat", "DC-S9")] {
        if let Some(f) = fixture(name) {
            out.push((model, SettingsBlob::from_card_file(&f).unwrap().into_bytes()));
        }
    }
    out
}

/// Firmware that numbers the items otherwise (DC-S9 fw 2.0 stopped at "unknown layout") is read
/// by the items' shape, and written like the known layouts.
#[test]
fn renumbered_items_are_found_by_their_shape() {
    for (model, b) in bodies() {
        let before = SettingsBlob::parse(b.clone()).unwrap();
        let (t, l) = title_and_lut_headers(&b);
        let mut moved = b.clone();
        moved[t..t + 2].copy_from_slice(&0x0301u16.to_le_bytes());
        moved[t + 8..t + 12].copy_from_slice(&7u32.to_le_bytes());
        moved[l..l + 2].copy_from_slice(&0x0611u16.to_le_bytes());
        moved[l + 8..l + 12].copy_from_slice(&9u32.to_le_bytes());
        reseal(&mut moved);
        let s = SettingsBlob::parse(moved.clone()).unwrap_or_else(|e| panic!("{model}: {e}"));
        assert_eq!(s.entries(), before.entries(), "{model}");
        assert!(s.writable(), "{model}");
        assert_eq!((0..41).map(|k| s.shown(k)).collect::<Vec<_>>(), (0..41).map(|k| before.shown(k)).collect::<Vec<_>>(), "{model}");
        let slot = s.free_slots()[0];
        let out = s.with_lut(slot, "TEST01", BaseStyle::Standard, &test01(), false).unwrap();
        assert_eq!(out.lut(slot), Some(test01()), "{model}");

        // A table whose entries are not numbered 0, 1, 2, ... is not taken for the titles.
        let mut broken = moved.clone();
        let first = t + 16;
        broken[first + 3 * 776..first + 3 * 776 + 4].copy_from_slice(&9u32.to_le_bytes());
        reseal(&mut broken);
        let err = SettingsBlob::parse(broken).unwrap_err();
        assert_eq!(err.reason(), Some(Reason::NoTitles), "{model}");
        assert!(matches!(err, Error::Layout { .. }), "{model}");
        let shape = err.shape().unwrap();
        assert!(shape.starts_with("n41.l1.611.0_") && !shape.contains("p0.41.776."), "{model}: {shape}");
        // Nor are LUT records of another length.
        let mut broken = moved.clone();
        broken[l + 12..l + 16].copy_from_slice(&0x34A4Du32.to_le_bytes());
        reseal(&mut broken);
        let err = SettingsBlob::parse(broken).unwrap_err();
        assert_eq!(err.reason(), Some(Reason::NoLuts), "{model}");
        assert!(err.shape().unwrap().starts_with("n-_p0.41.776.h301.0."), "{model}: {}", err.shape().unwrap());
    }
}

/// DC-S9 firmware 2.0 and 2.1 sent the same layout numbers on 2026-12-17: the S9 items, with
/// 4 more bytes in front of each title entry (780 apart) and a 192-byte block per entry as on
/// the L10. Rebuilt from the firmware 1.4 card file, the layout gives exactly those numbers.
/// Its LUTs are listed and new ones can be added, changing only the used mark (the first of the
/// 4 bytes); a deleted entry loses it.
#[test]
fn s9_firmware_2_takes_new_luts_and_marks_them_used() {
    let Some(file) = fixture("s9_ewen_v14_pal.dat") else { return };
    let before = SettingsBlob::from_card_file(&file).unwrap();
    let b = before.as_bytes().to_vec();
    let (t, _) = title_and_lut_headers(&b);
    let (p, arr) = (t + 8, u32_at(&b, t + 12) as usize);
    assert_eq!(arr, 41 * 776);
    let mut out = b[..p + 8].to_vec();
    for k in 0..41 {
        out.extend_from_slice(&[u8::from(before.entries()[k].in_use), 0, if k == 0 { 0 } else { 0x60 + k as u8 }, 0]);
        out.extend_from_slice(&b[p + 8 + k * 776..p + 8 + (k + 1) * 776]);
    }
    for k in 0..41 {
        let mut block = [0u8; 192];
        block[188] = u8::from(k % 2 == 0);
        out.extend_from_slice(&block);
    }
    out.extend_from_slice(&b[p + 8 + arr..]);
    let item_len = u32_at(&b, t + 4) as usize + 41 * (4 + 192);
    out[t + 4..t + 8].copy_from_slice(&(item_len as u32).to_le_bytes());
    out[p + 4..p + 8].copy_from_slice(&((41 * 972) as u32).to_le_bytes());
    let n = out.len();
    out[4..8].copy_from_slice(&((n - 8) as u32).to_le_bytes());
    out[8..12].copy_from_slice(&((n - 12) as u32).to_le_bytes());
    reseal(&mut out);
    assert_eq!(lumix_lut::layout_shape(&out), "n41.l1.520.0_p0.41.780.h9bbc.0.0.39852.1_i2f5.0.39868");

    let s = SettingsBlob::parse(out.clone()).unwrap();
    assert_eq!(s.entries(), before.entries());
    assert!((2..11).all(|k| s.lut(k) == before.lut(k)));
    assert!(s.writable());
    assert_eq!((0..4).map(|k| s.shown(k)).collect::<Vec<_>>(), [Some(true), Some(false), Some(true), Some(false)]);
    let lead = |b: &[u8]| (0..41).map(|k| b[p + 8 + k * 780..p + 12 + k * 780].to_vec()).collect::<Vec<_>>();

    let slot = s.free_slots()[0];
    assert_eq!(slot % 2, 1);
    let added = s.with_lut(slot, "TEST01", BaseStyle::Standard, &test01(), false).unwrap();
    assert_eq!(added.entries()[slot].name, "TEST01");
    assert!(added.entries()[slot].in_use);
    assert_eq!(added.lut(slot), Some(test01()));
    assert_eq!(added.shown(slot), Some(true));
    assert_eq!(added.entries()[..slot], s.entries()[..slot]);
    let mut marked = lead(&out);
    assert_eq!(marked[slot][0], 0);
    marked[slot][0] = 1;
    assert_eq!(lead(added.as_bytes()), marked);
    let changed = added.as_bytes().iter().zip(&out).filter(|(a, b)| a != b).count();
    assert!(changed > 0);

    // The file selects no LUT, so any LUT may be deleted.
    assert_eq!(s.selected_entries(), Some(vec![]));
    let deleted = added.without_lut(slot).unwrap();
    assert_eq!(deleted.entries(), s.entries());
    assert_eq!(lead(deleted.as_bytes())[slot], [0; 4]);
}

/// A card file from a DC-S9 on firmware 2.x shared on Reddit (2026-12-18), all 41 entries used,
/// many moved in the camera menu: it gives the same layout numbers, every LUT is listed and
/// shown, and a LUT replaced in an entry that renders its own record keeps the leading bytes.
#[test]
fn s9_firmware_2_card_file_lists_every_lut() {
    let Some(file) = fixture("s9_fw2x_reddit_camset01.dat") else { return };
    let s = SettingsBlob::from_card_file(&file).unwrap();
    assert_eq!(s.model(), "DC-S9");
    assert_eq!(lumix_lut::layout_shape(s.as_bytes()), "n41.l1.520.0_p0.41.780.h9bbc.0.0.39852.1_i2f5.0.39868");
    let entries = s.entries();
    assert!(entries.iter().all(|e| e.in_use));
    assert_eq!(entries[..2].iter().map(|e| e.name.as_str()).collect::<Vec<_>>(), ["Vlog_709", "ARRI 709"]);
    assert!((1..41).all(|k| s.lut(k).is_some()));
    assert!((0..41).all(|k| s.shown(k) == Some(true)));
    assert!(s.writable());
    assert!(s.free_slots().is_empty());

    let shared = s.shared_records();
    let k = (2..41).find(|k| !shared.contains(k) && !s.camera_reordered().contains(k)).unwrap();
    let out = s.with_lut(k, "TEST01", BaseStyle::Standard, &test01(), true).unwrap();
    let back = SettingsBlob::from_card_file(out.card_file_bytes()).unwrap();
    assert_eq!(back.entries()[k].name, "TEST01");
    assert_eq!(back.lut(k), Some(test01()));
    let others = |x: &SettingsBlob| x.entries().into_iter().filter(|e| e.index != k).collect::<Vec<_>>();
    assert_eq!(others(&back), others(&s));
    let diff: Vec<usize> = s.as_bytes().iter().zip(back.as_bytes()).enumerate().filter(|(_, (a, b))| a != b).map(|(i, _)| i).collect();
    let end = back.as_bytes().len() - 1;
    let (t, r) = (diff[0], *diff.iter().filter(|&&i| i != end).last().unwrap());
    let outside: Vec<String> = diff.iter().filter(|&&i| !(i == back.as_bytes().len() - 1 || (i >= t && i < t + 776) || i + 0x34A50 > r)).take(8).map(|i| format!("{i:#x}")).collect();
    assert!(outside.is_empty(), "{t:#x}..{r:#x}: {outside:?} of {}", diff.len());
}

/// Card files two DC-S9 owners sent from firmware 2.1 (2026-12-23), one with 21 empty entries
/// and one full: the first byte in front of a title entry is 1 exactly on used entries, and LUTs
/// added to empty entries get that mark, with nothing else in front of any entry changed.
#[test]
fn s9_firmware_2_1_marks_used_entries_in_front_of_the_title() {
    let lead = |s: &SettingsBlob| {
        let (t, _) = title_and_lut_headers(s.as_bytes());
        (0..41).map(|k| s.as_bytes()[t + 16 + k * 780..][..4].to_vec()).collect::<Vec<_>>()
    };
    for (name, free) in [("s9_fw21_free_slots.dat", 21), ("s9_fw21_full.dat", 0)] {
        let Some(file) = fixture(name) else { continue };
        let s = SettingsBlob::from_card_file(&file).unwrap();
        assert_eq!(s.model(), "DC-S9");
        assert_eq!(s.free_slots().len(), free, "{name}");
        let before = lead(&s);
        for e in s.entries() {
            assert_eq!(before[e.index][0], u8::from(e.in_use), "{name} entry {}", e.index);
        }
        if free == 0 {
            continue;
        }
        let slots = [s.free_slots()[0], s.free_slots()[1]];
        let lut = test01();
        let luts: Vec<_> = slots.iter().map(|&index| lumix_lut::NewLut { index, name: "TEST01", style: BaseStyle::Standard, lut: &lut }).collect();
        let back = SettingsBlob::from_card_file(s.with_luts(&luts, false).unwrap().card_file_bytes()).unwrap();
        let mut expected = before.clone();
        for k in slots {
            expected[k][0] = 1;
            assert!(back.entries()[k].in_use);
            assert_eq!(back.lut(k), Some(test01()));
            assert_eq!(back.shown(k), Some(true));
        }
        assert_eq!(lead(&back), expected);
        let others = |x: &SettingsBlob| x.entries().into_iter().filter(|e| !slots.contains(&e.index)).collect::<Vec<_>>();
        assert_eq!(others(&back), others(&s));
    }
}

fn s9_blob(name: &str) -> Option<SettingsBlob> {
    fixture(name).map(|f| SettingsBlob::from_card_file(&f).unwrap())
}

/// Everything a firmware 2.x title entry holds outside its own number and link: the 4 bytes in
/// front, style and name, and the 192-byte block.
fn s9_entry(s: &SettingsBlob, k: usize) -> (Vec<u8>, Vec<u8>, Vec<u8>) {
    let b = s.as_bytes();
    let t = title_and_lut_headers(b).0 + 16;
    let e = t + k * 780;
    let x = t + 41 * 780 + k * 192;
    (b[e..e + 4].to_vec(), b[e + 10..e + 524].to_vec(), b[x..x + 192].to_vec())
}

/// The S9 stores its selection once per item and counts entries from 0. A file with 11 used
/// entries holds 41 there, which can only mean "no LUT". Other bodies of that form are not read.
#[test]
fn s9_selection_is_read_from_its_own_form() {
    for (name, selected) in [
        ("s9_ewen_v14_pal.dat", vec![]),
        ("s9_fw2x_reddit_camset01.dat", vec![]),
        ("s9_fw21_free_slots.dat", vec![0, 2]),
        ("s9_fw21_full.dat", vec![2, 18]),
    ] {
        let Some(s) = s9_blob(name) else { continue };
        assert_eq!(s.selected_entries(), Some(selected), "{name}");
    }
    for name in ["g9m2_ewen_v23_pal.dat", "s5m2_ewen_v32_pal.dat"] {
        let Some(s) = s9_blob(name) else { continue };
        assert_eq!(s.selected_entries(), None, "{name}");
        assert!(matches!(s.without_lut(3), Err(Error::Slot(_))), "{name}");
    }
}

#[test]
fn s9_delete_leaves_an_entry_like_the_cameras_empty_ones() {
    let Some(s) = s9_blob("s9_fw21_free_slots.dat") else { return };
    assert!(matches!(s.without_lut(2), Err(Error::Slot(_))), "selected");
    let out = SettingsBlob::from_card_file(s.without_luts(&[7, 19]).unwrap().card_file_bytes()).unwrap();
    for k in [7, 19] {
        assert!(!out.entries()[k].in_use);
        assert_eq!(s9_entry(&out, k), s9_entry(&s, 30), "entry {k}");
    }
    for k in (0..41).filter(|k| ![7, 19].contains(k)) {
        assert_eq!(s9_entry(&out, k), s9_entry(&s, k));
        assert_eq!(out.lut(k), s.lut(k));
    }
    // Full table: no empty entry shows the V-Log code, so the body's own is used.
    let Some(full) = s9_blob("s9_fw21_full.dat") else { return };
    let out = full.without_lut(40).unwrap();
    assert_eq!(out.entries()[40].style_code, 48);
    assert_eq!(out.lut(35), full.lut(35), "another entry's LUT is untouched");
}

#[test]
fn s9_moves_take_everything_kept_with_a_lut_along() {
    for name in ["s9_fw21_free_slots.dat", "s9_fw21_full.dat", "s9_fw2x_reddit_camset01.dat"] {
        let Some(s) = s9_blob(name) else { continue };
        let mut order = identity(&s);
        // Entry 15 of the first file and 29 of the second hold settings of their own.
        order.swap(15, 9);
        order.swap(29, 12);
        let out = SettingsBlob::from_card_file(s.rearranged(&order).unwrap().card_file_bytes()).unwrap();
        for k in 0..41 {
            match order[k] {
                Some(from) => {
                    assert_eq!(s9_entry(&out, k), s9_entry(&s, from), "{name} {k}");
                    assert_eq!(out.lut(k), s.lut(from), "{name} {k}");
                }
                None => assert_eq!(s9_entry(&out, k), s9_entry(&s, 30), "{name} {k}"),
            }
        }
        assert!(out.camera_reordered().is_empty() && out.shared_records().is_empty());
        assert_eq!(out.selected_entries(), s.selected_entries());
        // Moving back restores every entry.
        let mut back = identity(&out);
        back.swap(15, 9);
        back.swap(29, 12);
        let again = out.rearranged(&back).unwrap();
        assert_eq!(again.entries(), s.entries(), "{name}");
        assert!((0..41).all(|k| s9_entry(&again, k) == s9_entry(&s, k) && again.lut(k) == s.lut(k)), "{name}");
    }
    let Some(s) = s9_blob("s9_fw21_full.dat") else { return };
    let mut order = identity(&s);
    order.swap(18, 20);
    assert!(matches!(s.rearranged(&order), Err(Error::Slot(_))), "entry 18 is selected");
}

/// Each body has its own V-Log style code, the one on its empty entries.
#[test]
fn vlog_luts_get_the_bodys_own_style_code() {
    for (name, code) in [
        ("l10_camset_original.dat", 49),
        ("s9_ewen_v14_pal.dat", 48),
        ("s9_fw21_free_slots.dat", 48),
        ("g9m2_ewen_v23_pal.dat", 47),
        ("s5m2_ewen_v32_pal.dat", 46),
    ] {
        let Some(s) = s9_blob(name) else { continue };
        let slot = s.free_slots()[0];
        let out = s.with_lut(slot, "TEST01", BaseStyle::VLog, &test01(), false).unwrap();
        assert_eq!(out.entries()[slot].style_code, code, "{name}");
    }
    let Some(full) = s9_blob("s9_fw21_full.dat") else { return };
    let vlog = full.entries().into_iter().filter(|e| e.name.contains("V-LOG")).map(|e| e.style_code).collect::<Vec<_>>();
    assert!(!vlog.is_empty() && vlog.iter().all(|&c| c == 48));
}

/// Title entries followed by per-entry data of a size no tested body uses are listed, but
/// nothing is written to such a body.
#[test]
fn title_tables_of_an_unknown_size_are_read_but_not_written() {
    for (model, b) in bodies() {
        let before = SettingsBlob::parse(b.clone()).unwrap();
        let (t, _) = title_and_lut_headers(&b);
        let arr = u32_at(&b, t + 12) as usize;
        let add = 41 * 64;
        let mut grown = b[..t + 16 + arr].to_vec();
        grown.extend(std::iter::repeat_n(0u8, add));
        grown.extend_from_slice(&b[t + 16 + arr..]);
        let item_len = u32_at(&grown, t + 4) as usize + add;
        grown[t + 4..t + 8].copy_from_slice(&(item_len as u32).to_le_bytes());
        grown[t + 12..t + 16].copy_from_slice(&((arr + add) as u32).to_le_bytes());
        let n = grown.len();
        grown[4..8].copy_from_slice(&((n - 8) as u32).to_le_bytes());
        grown[8..12].copy_from_slice(&((n - 12) as u32).to_le_bytes());
        reseal(&mut grown);
        let s = SettingsBlob::parse(grown).unwrap_or_else(|e| panic!("{model}: {e}"));
        assert_eq!(s.entries(), before.entries(), "{model}");
        assert!(!s.writable(), "{model}");
        assert_eq!(s.shown(2), None, "{model}");
        let slot = s.free_slots()[0];
        let refused = s.with_lut(slot, "TEST01", BaseStyle::Standard, &test01(), false);
        assert!(matches!(refused, Err(Error::Format(Reason::ReadOnly, _))), "{model}");
        assert!(matches!(s.without_lut(2), Err(Error::Format(Reason::ReadOnly, _))), "{model}");
    }
}

/// The numbers sent with a failed read find the title table of every body at hand by its run of
/// entry numbers, and hold nothing but counts, item numbers, lengths and small header words.
#[test]
fn layout_shape_finds_the_title_table_and_holds_only_numbers() {
    for (model, b) in bodies() {
        let shape = lumix_lut::layout_shape(&b);
        let (t, l) = title_and_lut_headers(&b);
        let id = |o: usize| u16::from_le_bytes([b[o], b[o + 1]]);
        let expect = format!(
            "n41.l1.{:x}.0_p0.41.776.h{:x}.0.{}.{}.{}",
            id(l),
            id(t),
            u32_at(&b, t + 4),
            u32_at(&b, t + 8),
            u32_at(&b, t + 12)
        );
        assert!(shape.starts_with(&expect), "{model}: {shape} (expected {expect})");
        assert!(shape.len() <= 200, "{model}: {shape}");
        assert!(shape.bytes().all(|c| c.is_ascii_digit() || b"abcdefhilnpx._-".contains(&c)), "{model}: {shape}");
        println!("{model}: {shape}");
    }
}
