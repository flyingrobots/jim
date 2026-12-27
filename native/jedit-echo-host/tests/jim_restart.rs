//! An acknowledgment crosses a real process boundary. Only the trusted
//! document directory is supplied to recovery. Pipe values are test oracles.
use jedit_echo_host::jim::{document::Document, Projection};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{self, BufRead, BufReader, Read, Write},
    path::Path,
    process::{Child, Command, Stdio},
    sync::mpsc::{self, Receiver},
    thread,
    time::Duration,
};
use tempfile::tempdir;

const STORE: &str = "document";
const INPUT: &str = "source.txt";
const OUTPUT: &str = "export.txt";
const ORIGINAL: &str = "aé";
const CHANGED: &str = "Aé";
const WRITER: &str = "JIM_RESTART_TEST_CHILD";
const RECORD: &str = "jim-restart ";
const TIMEOUT: Duration = Duration::from_secs(60);

fn signal(value: Value) {
    // Separate the frame from libtest progress, even without a trailing newline.
    let mut out = io::stdout().lock();
    writeln!(out, "\n{RECORD}{value}").unwrap();
    out.flush().unwrap();
}

fn wait_for_parent() {
    let mut go = [0];
    io::stdin().read_exact(&mut go).unwrap();
    assert_eq!(go, [1]);
}

fn toggle(document: &mut Document, prior: &Projection) -> Projection {
    let next = document
        .key(prior.sequence + 1, &prior.basis, "~", 0, false)
        .unwrap();
    assert!(next.evidence.is_some());
    next
}

fn checkpoint(document: &Document) -> Value {
    let Some(saved) = document.checkpoint().unwrap() else {
        return Value::Null;
    };
    json!({
        "head": saved.head, "basis": saved.basis,
        "checkpointId": saved.checkpoint_id, "digest": saved.digest,
    })
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Stop {
    Clean,
    AfterLaterEdit,
    AfterFirstEdit,
    BeforeReply,
}

impl Stop {
    fn exports(self) -> bool {
        matches!(self, Self::Clean | Self::AfterLaterEdit)
    }
}

// This child keeps its production lease until process termination. It never
// drops and reopens the session to manufacture an acknowledgment.
fn writer(stop: Stop) {
    wait_for_parent();
    let seed = if stop.exports() {
        fs::read_to_string(INPUT).unwrap()
    } else {
        ORIGINAL.to_owned()
    };
    let mut document = Document::create(Path::new(STORE), &seed).unwrap();
    let initial = document.session().projection().unwrap();
    let opening = document
        .session()
        .explain_range(&initial.basis, 0, 1)
        .unwrap();
    signal(json!({"initial":initial, "opening":opening}));
    wait_for_parent();
    if stop == Stop::BeforeReply {
        // The edit request has arrived. Never send a success reply, even
        // if settlement wins the race against interruption.
        signal(json!({"received":true}));
        let _result = toggle(&mut document, &initial);
        wait_for_parent();
        return;
    }
    let first = toggle(&mut document, &initial);
    let saved = if stop.exports() {
        let target = env::current_dir().unwrap().join(OUTPUT);
        let exported = document.export(&first.basis, &target).unwrap();
        assert_eq!(Some(exported), document.checkpoint().unwrap());
        checkpoint(&document)
    } else {
        Value::Null
    };
    // After the unsaved key returns, no second read, save or close can
    // accidentally flush the pending work before the parent kills us.
    if stop == Stop::AfterLaterEdit {
        let current = toggle(&mut document, &first);
        signal(json!({"first":first,"ack":current,"saved":saved}));
    } else {
        signal(json!({"first":first,"ack":first,"saved":saved}));
    }
    wait_for_parent();
    drop(document);
}

struct Writer {
    child: Child,
    frames: Receiver<String>,
}

impl Writer {
    fn spawn(dir: &Path, test_name: &str) -> Self {
        let mut child = Command::new(env::current_exe().unwrap())
            .args(["--exact", test_name, "--nocapture"])
            .env(WRITER, "1")
            .current_dir(dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let (tx, frames) = mpsc::channel();
        let output = child.stdout.take().unwrap();
        thread::spawn(move || {
            for line in BufReader::new(output).lines().map_while(Result::ok) {
                if let Some(frame) = line.strip_prefix(RECORD) {
                    if tx.send(frame.to_owned()).is_err() {
                        break;
                    }
                }
            }
        });
        Self { child, frames }
    }

    fn receive(&self) -> Value {
        let frame = self.frames.recv_timeout(TIMEOUT).expect("writer frame");
        serde_json::from_str(&frame).unwrap()
    }

    fn proceed(&mut self) {
        self.child.stdin.as_mut().unwrap().write_all(&[1]).unwrap();
    }

    fn finish(mut self, stop: Stop) {
        if stop == Stop::Clean {
            self.proceed();
        } else {
            assert!(self.child.try_wait().unwrap().is_none());
            self.child.kill().unwrap();
        }
        // Closing stdout ends the reader and drops the sole sender.
        assert_eq!(
            self.frames.recv_timeout(TIMEOUT),
            Err(mpsc::RecvTimeoutError::Disconnected)
        );
        let status = self.child.wait().unwrap();
        assert_eq!(status.success(), stop == Stop::Clean);
        #[cfg(unix)]
        if stop != Stop::Clean {
            use std::os::unix::process::ExitStatusExt;
            assert!(status.signal().is_some());
        }
    }
}

impl Drop for Writer {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn assert_explanation(document: &Document, view: &Projection) {
    let evidence = view.evidence.as_ref().unwrap();
    let report = json!(document.session().explain_range(&view.basis, 0, 1).unwrap());
    assert_eq!(report["basis"], view.basis);
    assert_eq!(report["head"], evidence.edit.head);
    assert_eq!(report["coverage"], "complete");
    assert_eq!(
        report["fragments"],
        json!([{
            "kind":"edit","start":0,"end":1,"evidence":evidence
        }])
    );
}

fn assert_unacknowledged(document: &Document, view: &Projection, opening: &Value) {
    assert_eq!(checkpoint(document), Value::Null);
    if view.sequence == 0 {
        assert_eq!(json!(view), opening["initial"]);
    } else {
        assert_eq!(view.sequence, 1);
        assert_eq!(view.text, CHANGED);
        assert_eq!(view.register, "a");
        assert_eq!(
            view.evidence.as_ref().unwrap().edit.prior_head,
            opening["opening"]["head"]
        );
        assert_explanation(document, view);
    }
}

fn assert_redelivery(
    root: &Path,
    opening: &Value,
    first: &Value,
    view: &Projection,
    saved: &Value,
) {
    let store = root.join(STORE);
    let mut document = Document::reopen(&store).unwrap();
    let prior = first["basis"].as_str().unwrap();
    let initial = opening["initial"]["basis"].as_str().unwrap();
    let retry = document.key(view.sequence, prior, "~", 0, false).unwrap();
    assert_eq!(&retry, view);

    // Neither a changed payload nor an older delivered request is the latest attempt.
    for (sequence, basis, key) in [(view.sequence, prior, "x"), (1, initial, "~")] {
        assert_eq!(
            document.key(sequence, basis, key, 0, false).unwrap_err(),
            "stale-basis"
        );
    }
    assert_eq!(&document.session().projection().unwrap(), view);
    drop(document);

    let recovered = Document::reopen(&store).unwrap();
    let durable = recovered.session().projection().unwrap();
    assert_eq!(&durable, view);
    assert_explanation(&recovered, &durable);
    assert_eq!(&checkpoint(&recovered), saved);
    assert_eq!(fs::read(root.join(OUTPUT)).unwrap(), CHANGED.as_bytes());
}

fn check_recovery(stop: Stop, name: &str) {
    if env::var_os(WRITER).is_some() {
        writer(stop);
        return;
    }
    let dir = tempdir().unwrap();
    let root = dir.path();
    if stop.exports() {
        fs::write(root.join(INPUT), ORIGINAL).unwrap();
    }
    let mut process = Writer::spawn(root, name);
    process.proceed();
    let opening = process.receive();
    assert_eq!(opening["initial"]["text"], ORIGINAL);
    process.proceed();
    let reply = process.receive();
    if stop.exports() {
        assert_eq!(fs::read(root.join(OUTPUT)).unwrap(), CHANGED.as_bytes());
    }
    process.finish(stop);

    let document = Document::reopen(&root.join(STORE)).unwrap();
    let view = document.session().projection().unwrap();
    if !stop.exports() {
        assert_eq!(fs::read_dir(root).unwrap().count(), 1);
        assert_eq!(checkpoint(&document), Value::Null);
    }
    if stop == Stop::BeforeReply {
        assert_eq!(reply, json!({"received":true}));
        assert_unacknowledged(&document, &view, &opening);
        return;
    }
    let first = &reply["first"];
    assert_eq!(first["text"], CHANGED);
    assert_eq!(first["sequence"], 1);
    assert_eq!(
        first["evidence"]["edit"]["priorHead"],
        opening["opening"]["head"]
    );
    assert_eq!(json!(view), reply["ack"]);
    assert_explanation(&document, &view);
    let saved = checkpoint(&document);
    assert_eq!(saved, reply["saved"]);
    if stop.exports() {
        assert_eq!(fs::read(root.join(INPUT)).unwrap(), ORIGINAL.as_bytes());
        assert_eq!(fs::read(root.join(OUTPUT)).unwrap(), CHANGED.as_bytes());
        assert_eq!(saved["head"], first["evidence"]["edit"]["head"]);
        assert_eq!(saved["basis"], first["basis"]);
        assert_eq!(
            hex::decode(saved["checkpointId"].as_str().unwrap())
                .unwrap()
                .len(),
            32
        );
        assert_eq!(
            saved["digest"],
            hex::encode(Sha256::digest(CHANGED.as_bytes()))
        );
    }
    if stop == Stop::AfterLaterEdit {
        assert_eq!(view.sequence, 2);
        assert_eq!(view.text, ORIGINAL);
        assert_eq!(view.register, "A");
        drop(document);
        assert_redelivery(root, &opening, first, &view, &saved);
        let evidence = view.evidence.unwrap();
        assert_eq!(evidence.edit.prior_head, saved["head"]);
        assert_ne!(evidence.edit.head, saved["head"]);
        assert_ne!(evidence.receipt, first["evidence"]["receipt"]);
    } else {
        assert_eq!(json!(view), *first);
    }
}

macro_rules! restart_test {
    ($name:ident,$stop:expr) => {
        #[test]
        fn $name() {
            check_recovery($stop, stringify!($name));
        }
    };
}

restart_test!(
    clean_exit_restores_the_exported_head_and_checkpoint,
    Stop::Clean
);
restart_test!(
    killed_writer_retains_later_work_without_another_save,
    Stop::AfterLaterEdit
);
restart_test!(
    killed_writer_recovers_a_buffer_that_never_had_a_file,
    Stop::AfterFirstEdit
);
restart_test!(
    interrupted_delivery_cannot_claim_an_acknowledgment,
    Stop::BeforeReply
);
