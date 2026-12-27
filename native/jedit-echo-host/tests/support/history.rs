use std::{
    io::{BufRead, BufReader, Write},
    path::Path,
    process::{Child, ChildStdout, Command, Stdio},
};

use serde_json::{json, Value};

pub struct Host {
    child: Child,
    stdout: BufReader<ChildStdout>,
    id: u32,
}

impl Host {
    pub fn start(wal: &Path) -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_jedit-echo-host"))
            .env("JEDIT_ECHO_WAL_DIR", wal)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .expect("start native reader");
        let stdout = BufReader::new(child.stdout.take().expect("stdout"));
        Self {
            child,
            stdout,
            id: 0,
        }
    }

    pub fn call(&mut self, request: &Value) -> Value {
        self.id += 1;
        let line = request.to_string();
        let input = self.child.stdin.as_mut().expect("stdin");
        writeln!(input, "{{\"requestId\":{},{}", self.id, &line[1..]).expect("write request");
        let mut response = String::new();
        self.stdout.read_line(&mut response).expect("read response");
        let answer: Value = serde_json::from_str(&response).expect("JSON response");
        assert_eq!(answer["requestId"], self.id, "{answer}");
        answer
    }

    pub fn open(&mut self, key: &str) -> Value {
        let opened = self.call(&json!({
            "kind": "open",
            "bufferKey": key,
            "initialText": "equal",
            "hostBasis": {"kind":"missing"}
        }));
        assert_eq!(opened["kind"], "opened", "{opened}");
        opened
    }
}

impl Drop for Host {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        let status = self.child.wait().expect("host exits on EOF");
        if !std::thread::panicking() {
            assert!(status.success());
        }
    }
}

pub fn query(open: &Value, limit: u32) -> Value {
    json!({"kind":"history","historyBinding":open["historyBinding"],"worldlineId":open["worldlineId"],
        "bufferId":open["bufferId"],"basisHeadId":open["headId"],"direction":"newest-first","limit":limit})
}

pub fn resume(start: &Value, page: &Value) -> Value {
    let mut next = start.clone();
    next["resume"] = json!({"frontier":page["frontier"],"handle":page["next"]});
    next
}

pub fn receipt(row: &Value) -> warp_core::CausalTickReceiptRef {
    let bytes = hex::decode(row["receipt"].as_str().expect("receipt")).expect("hex receipt");
    warp_core::CausalTickReceiptRef::from_canonical_bytes(
        bytes.try_into().expect("canonical width"),
    )
}
