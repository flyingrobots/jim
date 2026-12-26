//! WASM caller. The embedding process only moves bytes across the pipes.
//! This module creates the request and interprets the resulting receipt.
use std::cell::RefCell;

const SCOPE: usize = 137;
const RECEIPT: usize = 176;
const ROW: usize = RECEIPT + 5;
const START: u8 = 1;
const DENIED: u8 = 0;
const COMPLETE: u8 = 1;
const INCOMPLETE: u8 = 2;
const APPLIED: u8 = 1;
const HEADER: usize = 3;
const MAX_ROWS: u8 = 64;

thread_local! {
    static SLOT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn reset() {
    SLOT.with_borrow_mut(Vec::clear);
}

#[no_mangle]
pub extern "C" fn push(byte: u8) {
    SLOT.with_borrow_mut(|data| {
        assert!(data.len() < HEADER + ROW * usize::from(MAX_ROWS));
        data.push(byte);
    });
}

#[no_mangle]
pub extern "C" fn get(index: usize) -> u8 {
    SLOT.with_borrow(|data| data[index])
}

#[no_mangle]
pub extern "C" fn request(count: u8) -> usize {
    assert!((1..=MAX_ROWS).contains(&count));
    SLOT.with_borrow_mut(|data| {
        assert_eq!(data.len(), SCOPE);
        data.insert(0, START);
        data.push(count);
        let bytes = u16::try_from(ROW * usize::from(count)).expect("budget");
        data.extend(bytes.to_le_bytes());
        data.len()
    })
}

fn hex(data: &[u8]) -> String {
    use std::fmt::Write;
    let mut output = String::new();
    for byte in data {
        write!(output, "{byte:02x}").expect("hex");
    }
    output
}

fn report(data: &[u8]) -> String {
    if data == [DENIED] {
        return "denied".to_owned();
    }
    let coverage = match data[0] {
        COMPLETE => "complete",
        INCOMPLETE => "incomplete",
        _ => panic!("coverage"),
    };
    let mut output = format!("{coverage}:{}", data[1]);
    assert_eq!(data.len(), HEADER + ROW * usize::from(data[2]));
    for row in data[HEADER..].chunks_exact(ROW) {
        let operation = u32::from_le_bytes(row[RECEIPT..ROW - 1].try_into().expect("operation"));
        assert_eq!(row[ROW - 1], APPLIED);
        let worldline = hex(&row[..32]);
        let frontier = u64::from_le_bytes(row[32..40].try_into().expect("frontier"));
        let commit = hex(&row[48..80]);
        let receipt = hex(&row[144..RECEIPT]);
        let coordinate = hex(&row[..RECEIPT]);
        output.push_str(&format!(
            ":{operation}:applied:{receipt}:{worldline}:{frontier}:{commit}:{coordinate}"
        ));
    }
    output
}

#[no_mangle]
pub extern "C" fn response() -> usize {
    SLOT.with_borrow_mut(|data| {
        *data = report(data).into_bytes();
        data.len()
    })
}
