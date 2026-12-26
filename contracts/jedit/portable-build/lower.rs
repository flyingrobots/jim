// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

//! A closed projection of one reviewed pure Core program to the journal's
//! ordered decision ABI. The exact pin covers every predicate and byte splice.
//! New predicates or helper bodies require a separately reviewed projection.

use ambyte::{CoreExpr, CoreModule, CoreNode, CoreValue};

const SELECTED: &str = "sha256:2d56a1771fd22e68f51048e30f1b31ab95ae83fde96b9baecdfc1b80da5a5cbd";

pub(crate) fn ordinals(core: &CoreModule, digest: &str) -> Result<Vec<usize>, String> {
    if digest != SELECTED {
        return Err(format!("unsupported Core {digest}"));
    }
    let intent = core.intents.get("replaceRange").ok_or("missing entry")?;
    let [CoreNode::Let { value, .. }, CoreNode::Let { .. }] = intent.body.nodes.as_slice() else {
        return Err("unsupported decision body".to_owned());
    };
    let mut branch = value;
    let mut result = Vec::new();
    while let CoreExpr::If {
        then_value,
        else_value,
        ..
    } = branch
    {
        // The range condition tests validity. Its refusal is the false arm.
        let (refusal, next) = if matches!(then_value.as_ref(), CoreExpr::If { .. }) {
            (else_value, then_value)
        } else {
            (then_value, else_value)
        };
        result.push(tag(core, refusal)?);
        branch = next;
    }
    result.push(tag(core, branch)?);
    Ok(result)
}

fn tag(core: &CoreModule, expr: &CoreExpr) -> Result<usize, String> {
    let CoreExpr::Call { callee, .. } = expr else {
        return Err("missing decision helper".to_owned());
    };
    let (_, name) = callee.rsplit_once('.').ok_or("unqualified helper")?;
    let helper = core.functions.get(name).ok_or("unresolved helper")?;
    let CoreExpr::Const(CoreValue::Int { value, .. }) = &helper.body.result else {
        return Err("unsupported decision value".to_owned());
    };
    value.parse::<usize>().map_err(|error| error.to_string())
}
