//! Start the direct-file observer only.
#![forbid(unsafe_code)]
mod jim_process;

use std::{env, io, path::PathBuf};

fn main() -> anyhow::Result<()> {
    let mut args = env::args_os().skip(1);
    anyhow::ensure!(
        args.next().is_some_and(|flag| flag == "--jim") && args.next().is_none(),
        "expected --jim"
    );
    let root = env::var_os("JEDIT_ECHO_WAL_DIR")
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from);
    jim_process::serve(root.as_deref(), io::stdin().lock(), io::stdout().lock())
}
