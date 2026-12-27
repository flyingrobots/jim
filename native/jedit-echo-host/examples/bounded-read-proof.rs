//! W9 conformance process. Never open an editor session here.
#![forbid(unsafe_code)]
use jedit_echo_host::{bounded_read::BoundedReadSessions, host::handle_bounded_read, protocol};
use std::{env, path::PathBuf};

fn main() -> anyhow::Result<()> {
    let root = env::var_os("JEDIT_ECHO_WAL_DIR")
        .filter(|path| !path.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| anyhow::anyhow!("missing proof WAL directory"))?;
    let mut sessions = BoundedReadSessions::new(&root);
    protocol::serve(|request| handle_bounded_read(&mut sessions, request))
}
