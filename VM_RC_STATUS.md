# CheckerOS VM release-candidate status (2026-12-01)

**Status: WIP / not release-ready.** This branch is a safe staging branch; no default branch was modified.

## Verified local work artifacts
- CheckerOS VM manager WIP ZIP
- v86_64 persistent sparse disk source WIP ZIP
- Full integration WIP ZIP

The CheckerOS manager UI currently stores VM records, names, capacity metadata, and ISO blobs in IndexedDB. It does not yet launch the emulator.
The emulator-side sparse disk backend is present in the local WIP source package, but it is not built or runtime-verified.

## Blockers / not verified
- Rust/Cargo toolchain and browser build output unavailable in this environment.
- Local browser IndexedDB test did not complete; Chromium execution timed out.
- No guest OS boot, ISO/CD-ROM boot, guest-written disk persistence, multiple running VM instances, or Classic Mac launch has been verified.
- The CheckerOS HTML source is a large single-file project; the GitHub connector staging pass did not upload/commit that source.

No Firebase auth, accounts, credentials, or data were changed. No release was published.
