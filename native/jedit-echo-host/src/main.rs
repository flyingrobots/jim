#![forbid(unsafe_code)]

mod jim_process;

use std::env;
use std::io;
use std::path::PathBuf;

use jedit_echo_host::host::JeditEchoHost;
use jedit_echo_host::protocol;

const JIM_FLAG: &str = "--jim";
const WAL_DIR_ENV: &str = "JEDIT_ECHO_WAL_DIR";
const DEFAULT_WAL_DIR: &str = ".jedit/echo-wal";

fn main() -> anyhow::Result<()> {
    let mut args = env::args_os().skip(1);
    if let Some(flag) = args.next() {
        anyhow::ensure!(
            flag == JIM_FLAG && args.next().is_none(),
            "expected --jim or no arguments"
        );
        let root = env::var_os(WAL_DIR_ENV)
            .filter(|dir| !dir.is_empty())
            .map(PathBuf::from);
        return jim_process::serve(root.as_deref(), io::stdin().lock(), io::stdout().lock());
    }
    let wal_root = env::var_os(WAL_DIR_ENV)
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(DEFAULT_WAL_DIR));
    let mut host = JeditEchoHost::open(&wal_root)?;
    protocol::serve(|request| host.handle(request))
}
