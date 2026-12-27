//! This module owns the session binding for the compiled anchor law.
use super::{Evidence, Hash, Session};
use serde::{Deserialize, Serialize};
use warp_core::{content_address_v1::content_node_id, make_type_id, WarpId};
mod law;
#[cfg(test)]
mod tests;

/// A point with insertion bias or a nonempty half-open byte interval.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Location {
    /// Stay before an insertion at this byte.
    Left(u64),
    /// Follow an insertion at this byte.
    Right(u64),
    /// Keep the surviving text and exclude insertions at either boundary.
    Interval(u64, u64),
}

/// Refusals from the anchor boundary.
#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum AnchorError {
    /// No original byte remains in the interval.
    #[error("the edit consumed the interval")]
    Swallowed,
    /// The compiled law could not establish a result.
    #[error("anchor law refused the transition")]
    InvalidTransform,
    /// The requested observation no longer matches.
    #[error("capture needs the active basis")]
    StaleBasis,
    /// The bound text belongs to a different buffer.
    #[error("the anchor names a different buffer")]
    ForeignBuffer,
    /// The retained transition cannot connect these two heads.
    #[error("the anchor needs older evidence")]
    MissingHistory,
    /// The coordinate is outside the text, empty or splits a UTF-8 scalar.
    #[error("invalid anchor location")]
    InvalidLocation,
    /// A stored descriptor failed identity or format checks.
    #[error("invalid anchor record")]
    InvalidRecord,
    /// The active graph or the receipt could not be verified.
    #[error("invalid Jim observation")]
    InvalidEvidence,
}

/// Independent editor clients sharing the same position law.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Consumer {
    /// Editor selection endpoint or span.
    Selection,
    /// Comment thread placement.
    Comment,
    /// Diagnostic location.
    Diagnostic,
    /// Agent's intended target. Resolution grants no write authority.
    AgentTarget,
    /// A marked character, represented by one scalar interval.
    Mark,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    realm: Hash,
    buffer: Hash,
    head: Hash,
    consumer: Consumer,
    location: Location,
}

/// Immutable placement descriptor. Store its bytes alongside its id.
/// Several comments or diagnostics may share a placement.
pub struct Anchor {
    record: Record,
    bytes: Vec<u8>,
    id: Hash,
}

const ANCHOR_NODE: &str = "jim.Anchor/v1";
const ANCHOR_ATOM: &str = "jim.AnchorFact/v1";
const MAX_RECORD_BYTES: usize = 512;

impl Anchor {
    fn new(record: Record) -> Result<Self, AnchorError> {
        let bytes = serde_json::to_vec(&record).map_err(|_| AnchorError::InvalidRecord)?;
        let id = content_node_id(
            WarpId(record.realm),
            make_type_id(ANCHOR_NODE),
            make_type_id(ANCHOR_ATOM),
            &bytes,
            &[],
        )
        .map_err(|_| AnchorError::InvalidRecord)?
        .0;
        Ok(Self { record, bytes, id })
    }

    /// Content identity of the original placement, stable across resolution.
    #[must_use]
    pub fn id(&self) -> [u8; 32] {
        self.id
    }

    /// Copy the exact version-one descriptor. It contains no file content.
    #[must_use]
    pub fn bytes(&self) -> Vec<u8> {
        self.bytes.clone()
    }

    /// Recover a descriptor using an independently retained placement id.
    /// The session still has to check its buffer, head and UTF-8 boundaries.
    ///
    /// # Errors
    /// Refuses a foreign identity, oversized, malformed or noncanonical bytes.
    pub fn restore(id: [u8; 32], bytes: &[u8]) -> Result<Self, AnchorError> {
        if bytes.len() > MAX_RECORD_BYTES {
            return Err(AnchorError::InvalidRecord);
        }
        let record = serde_json::from_slice(bytes).map_err(|_| AnchorError::InvalidRecord)?;
        let anchor = Self::new(record)?;
        if anchor.id != id || anchor.bytes != bytes {
            return Err(AnchorError::InvalidRecord);
        }
        Ok(anchor)
    }
}

/// A read-only answer at a verified Jim basis.
#[derive(Debug)]
pub struct Placement {
    /// Original placement id.
    pub id: [u8; 32],
    /// Editor client to which this answer belongs.
    pub consumer: Consumer,
    /// Coordinates in the resulting text.
    pub location: Location,
    /// Projection basis for the next read or capture.
    pub basis: String,
    /// The verified transition, absent when no edit separated the heads.
    pub evidence: Option<Evidence>,
}

impl Location {
    fn check(self, text: &str, consumer: Consumer) -> Result<(), AnchorError> {
        let (a, z) = self.bounds();
        let offset = |n| usize::try_from(n).map_err(|_| AnchorError::InvalidLocation);
        let selected = text
            .get(offset(a)?..offset(z)?)
            .ok_or(AnchorError::InvalidLocation)?;
        if matches!(self, Self::Interval(..)) && selected.is_empty()
            || consumer == Consumer::Mark && selected.chars().count() != 1
        {
            return Err(AnchorError::InvalidLocation);
        }
        Ok(())
    }
}

impl Session {
    /// Bind an editor position to the current Echo buffer and head.
    ///
    /// # Errors
    /// Rejects an unverified or stale view and invalid byte boundaries.
    pub fn anchor(
        &self,
        basis: &str,
        consumer: Consumer,
        location: Location,
    ) -> Result<Anchor, AnchorError> {
        self.capture(basis, consumer, |_| Ok(location))
    }

    /// Mark the scalar beginning at this byte in the observed text.
    ///
    /// # Errors
    /// Rejects stale observations, split scalars and offsets at or beyond EOF.
    pub fn mark(&self, basis: &str, start: u64) -> Result<Anchor, AnchorError> {
        self.capture(basis, Consumer::Mark, |text| {
            let offset = usize::try_from(start).map_err(|_| AnchorError::InvalidLocation)?;
            let scalar = text
                .get(offset..)
                .and_then(|tail| tail.chars().next())
                .ok_or(AnchorError::InvalidLocation)?;
            let width =
                u64::try_from(scalar.len_utf8()).map_err(|_| AnchorError::InvalidLocation)?;
            let end = start
                .checked_add(width)
                .ok_or(AnchorError::InvalidLocation)?;
            Ok(Location::Interval(start, end))
        })
    }

    fn capture(
        &self,
        basis: &str,
        consumer: Consumer,
        locate: impl FnOnce(&str) -> Result<Location, AnchorError>,
    ) -> Result<Anchor, AnchorError> {
        let snapshot = self.snapshot().map_err(|_| AnchorError::InvalidEvidence)?;
        let head = snapshot.head;
        let view = self
            .project(snapshot)
            .map_err(|_| AnchorError::InvalidEvidence)?;
        if basis != view.basis {
            return Err(AnchorError::StaleBasis);
        }
        let location = locate(&view.text)?;
        location.check(&view.text, consumer)?;
        Anchor::new(Record {
            realm: self.realm.fence().realm,
            buffer: self.buffer.0,
            head,
            consumer,
            location,
        })
    }

    /// Project a retained placement through at most one committed edit.
    /// Re-capture at the returned basis before accepting another edit.
    ///
    /// # Errors
    /// Refuses foreign buffers, missing history, invalid observations and
    /// intervals whose original bytes were wholly replaced.
    pub fn resolve_anchor(&self, anchor: &Anchor) -> Result<Placement, AnchorError> {
        let record = &anchor.record;
        if self.realm.fence().realm != record.realm || self.buffer.0 != record.buffer {
            return Err(AnchorError::ForeignBuffer);
        }
        let snapshot = self.snapshot().map_err(|_| AnchorError::InvalidEvidence)?;
        let head = snapshot.head;
        let view = self
            .project(snapshot)
            .map_err(|_| AnchorError::InvalidEvidence)?;
        let (location, evidence) = if head == record.head {
            (record.location, None)
        } else {
            let evidence = view.evidence.ok_or(AnchorError::MissingHistory)?;
            let span = &evidence.edit;
            if span.second.is_some() || span.prior_head != hex::encode(record.head) {
                return Err(AnchorError::MissingHistory);
            }
            // The retained register contains the whole displaced prefix.
            let suffix = view
                .text
                .get(usize::from(span.result_end)..)
                .ok_or(AnchorError::InvalidEvidence)?;
            record
                .location
                .check(&(view.register + suffix), record.consumer)?;
            let edit = [
                span.start.into(),
                span.prior_end.into(),
                span.result_end.into(),
            ];
            (
                law::evaluate(record.head, record.location, edit)?,
                Some(evidence),
            )
        };
        location.check(&view.text, record.consumer)?;
        Ok(Placement {
            id: anchor.id,
            consumer: record.consumer,
            location,
            basis: view.basis,
            evidence,
        })
    }
}
