//! One active native observer and at most one unconsumed Echo continuation.
mod law;
pub mod wire;

use warp_core::{
    scoped_history::{
        Aperture, Continuation, Disclosure, Grant, Head, HistoryError, Limits, Observer,
        ScopedHistory, View, MAX_CANDIDATES, ROW_BYTES,
    },
    Hash, NodeId, TrustedRuntimeHost, WorldlineId,
};

use crate::{identity::node_id_hex, protocol::HostResponse, rope::buffer_snapshot};
use law::EditLaw;
use wire::{Binding, Page, Request, EDIT_EVIDENCE};

const MAX_CALLS: usize = 4;
const MAX_ROWS: usize = 64;
const EDIT_POLICY: &[u8] = b"jedit.history.retained-edits.v1";

#[derive(Default)]
pub(crate) struct Session {
    active: Option<Active>,
}

struct Active {
    observer: Observer,
    grant: Grant,
    binding: String,
    worldline: WorldlineId,
    buffer: NodeId,
    pending: Option<Pending>,
}

struct Pending {
    view: View,
    handle: String,
    cursor: Continuation,
}

enum Failure {
    Denied,
    Stale,
    Invalid,
    Unavailable,
}

impl Failure {
    fn response(self, request_id: u64) -> HostResponse {
        let code = match self {
            Self::Denied => "history-denied",
            Self::Stale => "history-stale",
            Self::Invalid => "history-invalid",
            Self::Unavailable => "history-unavailable",
        };
        HostResponse::Obstructed {
            request_id,
            code: code.to_owned(),
            message: "History request could not be served".to_owned(),
        }
    }
}

fn fresh() -> Result<Hash, Failure> {
    let mut token = Hash::default();
    getrandom::fill(&mut token).map_err(|_| Failure::Unavailable)?;
    Ok(token)
}

impl Session {
    /// A recovered graph alone confers no reading authority. Only a successful
    /// Open provisions a fresh observer, never restored from a previous process.
    pub(crate) fn activate(&mut self, worldline: WorldlineId, buffer: NodeId) -> Option<Binding> {
        self.active = None;
        let binding = hex::encode(fresh().ok()?);
        self.active = Some(Active {
            observer: Observer(fresh().ok()?),
            grant: Grant(fresh().ok()?),
            binding: binding.clone(),
            worldline,
            buffer,
            pending: None,
        });
        Some(Binding {
            worldline_id: hex::encode(worldline.as_bytes()),
            history_binding: binding,
        })
    }

    pub(crate) fn close(&mut self, request_id: u64, binding: &str) -> HostResponse {
        if self
            .active
            .as_ref()
            .is_some_and(|active| active.binding == binding)
        {
            self.active = None;
            HostResponse::HistoryClosed { request_id }
        } else {
            Failure::Denied.response(request_id)
        }
    }

    pub(crate) fn read(&mut self, host: &TrustedRuntimeHost, request: Request) -> HostResponse {
        let id = request.request_id;
        match self
            .active
            .as_mut()
            .ok_or(Failure::Denied)
            .and_then(|active| active.read(host, request))
        {
            Ok(page) => HostResponse::HistoryPage(Box::new(page)),
            Err(error) => error.response(id),
        }
    }
}

impl Active {
    /// Validate the live selection before reading a graph fact. The caller
    /// never supplies the key used to look up the buffer in the graph.
    fn view(&self, host: &TrustedRuntimeHost, request: &Request) -> Result<View, Failure> {
        if request.history_binding != self.binding
            || request.worldline_id != hex::encode(self.worldline.as_bytes())
            || request.buffer_id != node_id_hex(self.buffer)
        {
            return Err(Failure::Denied);
        }
        if !(1..=MAX_ROWS).contains(&request.limit) {
            return Err(Failure::Invalid);
        }
        let lane = host
            .runtime()
            .worldlines()
            .get(&self.worldline)
            .ok_or(Failure::Unavailable)?;
        let graph = lane.state();
        let store = graph
            .store(&graph.root().warp_id)
            .ok_or(Failure::Unavailable)?;
        let snapshot = buffer_snapshot(store, self.buffer).map_err(|_| Failure::Unavailable)?;
        if request.basis_head_id != node_id_hex(snapshot.head_id) {
            return Err(Failure::Stale);
        }
        let mut view = View {
            worldline_id: self.worldline,
            frontier: lane.frontier_tick(),
            direction: request.direction.into(),
            aperture: Aperture(*self.buffer.as_bytes()),
            head: Head(*snapshot.head_id.as_bytes()),
            disclosure: Disclosure(blake3::hash(EDIT_POLICY).into()),
        };
        if let Some(resume) = &request.resume {
            let prior = self.pending.as_ref().ok_or(Failure::Stale)?;
            // Other activity may advance the worldline. Resume at the frozen
            // frontier, with the precise intra-tick position retained by Echo.
            view.frontier = prior.view.frontier;
            if resume.handle != prior.handle
                || prior.view != view
                || resume.frontier != view.frontier.as_u64().to_string()
            {
                return Err(Failure::Stale);
            }
        }
        Ok(view)
    }

    fn read(&mut self, host: &TrustedRuntimeHost, request: Request) -> Result<Page, Failure> {
        let view = self.view(host, &request)?;
        let law = EditLaw { active: self, view };
        let reader = ScopedHistory::new(host, self.observer, &law);
        let mut rows = Vec::with_capacity(request.limit);
        let mut calls = 0;
        let mut cursor;
        let mut resume = request
            .resume
            .as_ref()
            .and(self.pending.as_ref())
            .map(|p| &p.cursor);
        let coverage = loop {
            let candidates = (request.limit - rows.len()).min(MAX_CANDIDATES);
            let limits = Limits {
                candidates,
                row_bytes: candidates * ROW_BYTES,
            };
            calls += 1;
            let page = reader
                .read(view, limits, resume)
                .map_err(|error| match error {
                    HistoryError::Denied => Failure::Denied,
                    HistoryError::InvalidLimits => Failure::Invalid,
                    HistoryError::Unavailable => Failure::Unavailable,
                })?;
            rows.extend(page.rows.into_iter().map(wire::Entry::from));
            cursor = page.next;
            if cursor.is_none() || calls == MAX_CALLS || rows.len() == request.limit {
                // Echo's coverage is cumulative across the entire cursor chain.
                break page.coverage;
            }
            resume = cursor.as_ref();
        };
        // Publish the replacement only after all reads and any token generation
        // succeed. A mismatch or obstruction cannot advance the saved cursor.
        let pending = match cursor {
            Some(cursor) => Some(Pending {
                view,
                handle: hex::encode(fresh()?),
                cursor,
            }),
            None => None,
        };
        let next = pending.as_ref().map(|saved| saved.handle.clone());
        self.pending = pending;
        Ok(Page {
            scope: request,
            frontier: view.frontier.as_u64().to_string(),
            calls,
            rows,
            next,
            coverage,
            evidence: EDIT_EVIDENCE,
        })
    }
}
