//! Photo sending for the sosang app (from PhotoCourier): list JPG and HEIF photos in a folder,
//! preview them upright, level and adjust them by hand, and write copies to another folder
//! without touching the originals.

pub mod adjust;
pub mod camera_look;
mod camera_table;
pub mod denoise;
pub mod dng;
pub mod effects;
pub mod exif;
pub mod film;
pub mod heif;
pub mod export;
pub mod image;
pub mod import;
pub mod raw;
pub mod scan;
pub mod sidecar;
pub mod strip;

pub use export::{export, Format, Job};
pub use scan::{list, Kind, PhotoEntry};

/// Why a photo could not be read or written. The app shows its own wording per kind.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    /// Not a readable photo (damaged, truncated, or not a JPEG or HEIF at all).
    Unreadable,
    /// A photo this app does not process (CMYK, a HEIF feature the decoder lacks, too large).
    Unsupported,
    Encode,
    /// The folder or file could not be read.
    Read(String),
    /// The destination could not be written.
    Write(String),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Unreadable => f.write_str("not a readable photo"),
            Error::Unsupported => f.write_str("unsupported photo"),
            Error::Encode => f.write_str("encoding failed"),
            Error::Read(e) => write!(f, "read failed: {e}"),
            Error::Write(e) => write!(f, "write failed: {e}"),
        }
    }
}

impl std::error::Error for Error {}
