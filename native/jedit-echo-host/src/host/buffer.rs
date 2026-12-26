use super::*;
impl JeditEchoHost {
    /// Opens the buffer for a host coordinate. An existing buffer is reused
    /// only when its anchored import names the coordinate's current basis;
    /// otherwise the open is obstructed and nothing is written. A new buffer
    /// and its anchor are created together in one admitted Tick.
    pub(super) fn open_buffer(
        &mut self,
        request_id: u64,
        buffer_key: String,
        initial_text: String,
        projection_path: Option<String>,
        host_basis: HostBasis,
    ) -> HostResult<HostResponse> {
        // A new activation retires even an earlier open of the same buffer.
        self.history = crate::history::Session::default();
        let current = host_basis.to_import()?;
        match reopen_buffer(
            self.store()?,
            &buffer_key,
            projection_path.as_deref(),
            &current,
        )? {
            Reopen::Absent => {}
            Reopen::Reuse(snapshot, anchor) => {
                return Ok(HostResponse::Opened {
                    request_id,
                    history: self.history.activate(self.worldline_id, snapshot.buffer_id),
                    buffer: (*snapshot).into(),
                    import_anchor: ImportAnchorResponse::from(&anchor),
                    receipt_id: None,
                    admitted_tick_id: None,
                });
            }
            Reopen::Refused(refusal) => {
                return Ok(HostResponse::Obstructed {
                    request_id,
                    code: refusal.code().to_owned(),
                    message: refusal.message(&buffer_key),
                });
            }
        }
        // Codec.edict decodeBuffer bounds the UTF-8 field, including
        // keys whose character count is smaller than their encoded length.
        const MAX_BUFFER_KEY_BYTES: usize = 4096;
        if buffer_key.len() > MAX_BUFFER_KEY_BYTES {
            return Err(HostError::InvalidRequest(
                "buffer key exceeds authored byte limit".into(),
            ));
        }
        let (import_host_basis, import_sha256, import_byte_length) =
            generated_import_host_basis(&current)?;
        let intent = pack_create_buffer_worldline_intent(&CreateBufferWorldlineVars {
            input: CreateBufferWorldlineInput {
                bufferKey: buffer_key.clone(),
                initialText: initial_text,
                projectionPath: projection_path,
                importHostBasis: import_host_basis,
                importSha256: import_sha256,
                importByteLength: import_byte_length,
            },
        })
        .map_err(|error| HostError::Protocol(format!("pack create intent: {error:?}")))?;
        let receipt = self.submit_generated_intent(intent, OP_CREATE_BUFFER_WORLDLINE)?;
        let snapshot = existing_buffer(self.store()?, &buffer_key)?.ok_or_else(|| {
            HostError::IntentNotApplied("create receipt did not produce a buffer fact".to_owned())
        })?;
        let anchor = read_import_anchor(self.store()?, snapshot.buffer_id)?;
        if anchor.host_basis != current || NodeId::from(anchor.head_id) != snapshot.head_id {
            return Err(HostError::IntentNotApplied(
                "create receipt did not anchor the imported head".to_owned(),
            ));
        }
        Ok(HostResponse::Opened {
            request_id,
            history: self.history.activate(self.worldline_id, snapshot.buffer_id),
            buffer: snapshot.into(),
            import_anchor: ImportAnchorResponse::from(&anchor),
            receipt_id: Some(hex::encode(receipt.tick_receipt_digest)),
            admitted_tick_id: Some(tick_id(&receipt)),
        })
    }

    pub(super) fn replace_range(
        &mut self,
        request_id: u64,
        buffer_id: String,
        basis_head_id: String,
        start_byte: u64,
        end_byte: u64,
        insert_text: String,
    ) -> HostResult<HostResponse> {
        let buffer_node = parse_node_id(&buffer_id)?;
        let observed_head = parse_node_id(&basis_head_id)?;
        let basis = buffer_snapshot(self.store()?, buffer_node)?;
        // The offsets were chosen against the head the caller observed. Refuse
        // before planning or submitting anything when that is not the head the
        // buffer holds now; the intent below carries the caller's head, so
        // Echo's admission makes the same comparison again.
        if observed_head != basis.head_id {
            return Ok(HostResponse::Obstructed {
                request_id,
                code: STALE_BASIS_CODE.to_owned(),
                message: format!(
                    "stale replace basis {}; canonical head is {}",
                    node_id_hex(observed_head),
                    node_id_hex(basis.head_id)
                ),
            });
        }
        let edit = crate::rope::edit_schedule::ScheduleEdit {
            buffer_id: buffer_node,
            basis_head_id: observed_head,
            start_byte,
            end_byte,
            replacement: insert_text.as_bytes(),
        };
        let head = WriterHeadKey {
            worldline_id: self.worldline_id,
            head_id: make_head_id(DEFAULT_HEAD_LABEL),
        };
        let (receipt, package_sha256) = self.authored.apply(&mut self.host, head, edit)?;
        let snapshot = buffer_snapshot(self.store()?, buffer_node)?;
        if snapshot.head_id == basis.head_id {
            return Err(HostError::IntentNotApplied(
                "replace receipt did not advance the canonical rope head".to_owned(),
            ));
        }
        Ok(HostResponse::Applied {
            package_sha256,
            commit_id: hex::encode(receipt.commit_hash),
            request_id,
            buffer: BufferResponse::from(snapshot),
            receipt_id: hex::encode(receipt.tick_receipt_digest),
            admitted_tick_id: tick_id(&receipt),
        })
    }
}
