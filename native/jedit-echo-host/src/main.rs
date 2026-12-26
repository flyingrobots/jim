#![forbid(unsafe_code)]

mod jim_process;

use std::env;
use std::io::{self, BufReader, Write};
use std::path::PathBuf;

use jedit_echo_host::bounded_read::limits::MAX_FRAME_BYTES;
use jedit_echo_host::frame::{read_frame, request_id_prefix, Frame};
use jedit_echo_host::host::JeditEchoHost;
use jedit_echo_host::protocol::{HostRequest, HostResponse};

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
    let mut stdin = BufReader::new(io::stdin().lock());
    let mut stdout = io::BufWriter::new(io::stdout().lock());
    loop {
        let response = match read_frame(&mut stdin, MAX_FRAME_BYTES)? {
            Frame::End => return Ok(()),
            Frame::TooLarge { request_id } => HostResponse::Obstructed {
                request_id,
                code: "frame-too-large".to_owned(),
                message: format!("a request line may not exceed {MAX_FRAME_BYTES} bytes"),
            },
            Frame::Line(line) if line.iter().all(u8::is_ascii_whitespace) => continue,
            Frame::Line(line) => match request_id_prefix(&line) {
                // The wire contract: `requestId` is the first field. A line
                // that breaks it has no trustworthy id, so it is answered as 0.
                None => HostResponse::Obstructed {
                    request_id: 0,
                    code: "invalid-protocol-request".to_owned(),
                    message: "a request must begin {\"requestId\":<digits>,".to_owned(),
                },
                Some(request_id) => match serde_json::from_slice::<HostRequest>(&line) {
                    Ok(request) => host.handle(request),
                    Err(error) => HostResponse::Obstructed {
                        request_id,
                        code: "invalid-protocol-request".to_owned(),
                        message: error.to_string(),
                    },
                },
            },
        };
        serde_json::to_writer(&mut stdout, &response)?;
        stdout.write_all(b"\n")?;
        stdout.flush()?;
    }
}
