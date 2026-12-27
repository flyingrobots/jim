//! One process step of Jim's atom write, for the recovery proof.
//!
//! Each command opens the worldline over the WAL directory given (recovering
//! what it holds) and prints one JSON report per line:
//!
//! - `write <wal> <current> <new>`: submit, tick once, report.
//! - `submit-abort <wal> <current> <new>`: submit, report, then abort the
//!   process: it dies after the acceptance record, before any tick.
//! - `write-abort <wal> <current> <new>`: submit, tick once, report, then
//!   abort: it dies after the tick record, with no orderly shutdown.
//! - `recover <wal> <submission-hex>`: report what was recovered, tick once,
//!   report again.
#![forbid(unsafe_code)]

use std::io::Write;
use std::path::Path;
use std::process::{abort, ExitCode};

use jedit_echo_host::atom_write::{AtomWorld, WriteReport};

fn print(stage: &str, report: &WriteReport) -> anyhow::Result<()> {
    let mut stdout = std::io::stdout().lock();
    serde_json::to_writer(
        &mut stdout,
        &serde_json::json!({ "stage": stage, "report": report }),
    )?;
    stdout.write_all(b"\n")?;
    stdout.flush()?;
    Ok(())
}

fn submission(hex_id: &str) -> anyhow::Result<[u8; 32]> {
    hex::decode(hex_id)?
        .try_into()
        .map_err(|_| anyhow::anyhow!("a submission id is 32 bytes"))
}

fn run(args: &[String]) -> anyhow::Result<()> {
    match args {
        [command, wal, current, new]
            if matches!(command.as_str(), "write" | "submit-abort" | "write-abort") =>
        {
            let mut world = AtomWorld::open(Path::new(wal))?;
            let id = world.submit(current.as_bytes(), new.as_bytes())?;
            if command == "submit-abort" {
                print("submitted", &world.report(&id)?)?;
                abort();
            }
            world.tick()?;
            print("ticked", &world.report(&id)?)?;
            if command == "write-abort" {
                abort();
            }
            Ok(())
        }
        [command, wal, id] if command == "recover" => {
            let id = submission(id)?;
            let mut world = AtomWorld::open(Path::new(wal))?;
            print("recovered", &world.report(&id)?)?;
            world.tick()?;
            print("ticked", &world.report(&id)?)?;
            Ok(())
        }
        _ => anyhow::bail!(
            "usage: jim-atom-write write|submit-abort|write-abort <wal> <current> <new> | recover <wal> <submission-hex>"
        ),
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match run(&args) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("jim-atom-write: {error:#}");
            ExitCode::FAILURE
        }
    }
}
