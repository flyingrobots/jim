//! Literal contract cases and a bounded check of translation invariance.
use super::{AnchorError, Location};
use Location::{Interval, Left, Right};

fn through(location: Location, span: [u64; 3]) -> Result<Location, AnchorError> {
    super::law::evaluate([3; 32], location, span)
}

fn moved(location: Location, span: [u64; 3]) -> Location {
    through(location, span).expect("anchor survives")
}

// The four points preserve the legacy transform contract. The third span
// coordinate is the exclusive resulting end.
#[test]
fn points_preserve_insertion_bias() {
    assert_eq!(moved(Left(5), [5, 5, 11]), Left(5));
    assert_eq!(moved(Right(5), [5, 5, 11]), Right(11));
}

#[test]
fn points_follow_the_suffix_and_collapse_inside_a_deletion() {
    assert_eq!(moved(Right(1), [4, 8, 10]), Right(1));
    assert_eq!(moved(Left(10), [4, 8, 10]), Left(12));
    assert_eq!(moved(Left(6), [4, 8, 4]), Left(4));
    assert_eq!(moved(Right(6), [4, 8, 4]), Right(4));
    assert_eq!(moved(Left(4), [4, 8, 6]), Left(4));
    assert_eq!(moved(Right(8), [4, 8, 6]), Right(6));
}

#[test]
fn interval_excludes_insertions_at_its_edges() {
    let target = Interval(4, 9);
    assert_eq!(moved(target, [4, 4, 7]), Interval(7, 12));
    assert_eq!(moved(target, [9, 9, 12]), target);
    assert_eq!(moved(target, [6, 6, 9]), Interval(4, 12));
}

#[test]
fn replacement_before_within_and_after_an_interval() {
    let target = Interval(4, 9);
    assert_eq!(moved(target, [1, 3, 2]), Interval(3, 8));
    assert_eq!(moved(target, [5, 7, 8]), Interval(4, 10));
    assert_eq!(moved(target, [10, 12, 10]), target);
}

#[test]
fn crossing_one_edge_keeps_only_the_surviving_part() {
    let target = Interval(4, 9);
    assert_eq!(moved(target, [2, 6, 3]), Interval(3, 6));
    assert_eq!(moved(target, [6, 10, 8]), Interval(4, 6));
    assert_eq!(moved(target, [4, 6, 7]), Interval(7, 10));
    assert_eq!(moved(target, [6, 9, 8]), Interval(4, 6));
}

#[test]
fn a_swallowed_interval_cannot_attach_to_the_inserted_text() {
    for span in [[2, 10, 3], [4, 9, 4], [4, 9, 9]] {
        assert_eq!(through(Interval(4, 9), span), Err(AnchorError::Swallowed));
    }
}

#[test]
fn translation_is_independent_of_the_origin_of_byte_coordinates() {
    for offset in 0..16 {
        for inserted in 1..=4 {
            let delta = [offset, offset, offset + inserted];
            let start = offset + 1;
            let end = start + 5;
            assert_eq!(
                moved(Interval(start, end), delta),
                Interval(start + inserted, end + inserted)
            );
        }
    }
}

#[test]
fn invalid_records_fail_even_when_their_digest_matches() {
    use super::{Anchor, Consumer, Record};
    let record = Record {
        realm: [255; 32],
        buffer: [255; 32],
        head: [255; 32],
        consumer: Consumer::AgentTarget,
        location: Interval(4095, 4096),
    };
    let anchor = Anchor::new(record).unwrap();
    let bytes = anchor.bytes();
    assert_eq!(Anchor::restore(anchor.id(), &bytes).unwrap().bytes(), bytes);
    let mut padded = bytes;
    padded.push(b' ');
    for invalid in [padded, vec![], vec![0xff], vec![b' '; 513]] {
        let digest = warp_core::content_address_v1::content_node_id(
            warp_core::WarpId([255; 32]),
            warp_core::make_type_id("jim.Anchor/v1"),
            warp_core::make_type_id("jim.AnchorFact/v1"),
            &invalid,
            &[],
        )
        .unwrap()
        .0;
        assert!(matches!(
            Anchor::restore(digest, &invalid),
            Err(AnchorError::InvalidRecord)
        ));
    }
}

#[test]
fn placement_identity_uses_the_echo_content_address_in_the_session_realm() {
    use super::{Anchor, Consumer, Record};
    use warp_core::{content_address_v1::content_node_id, make_type_id, WarpId};
    let realm = [255; 32];
    let anchor = Anchor::new(Record {
        realm,
        buffer: [254; 32],
        head: [253; 32],
        consumer: Consumer::AgentTarget,
        location: Interval(4095, 4096),
    })
    .unwrap();
    let expected = content_node_id(
        WarpId(realm),
        make_type_id("jim.Anchor/v1"),
        make_type_id("jim.AnchorFact/v1"),
        &anchor.bytes(),
        &[],
    )
    .unwrap();
    assert_eq!(anchor.id(), expected.0);
}
