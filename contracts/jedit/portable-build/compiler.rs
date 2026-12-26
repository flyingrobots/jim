// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

//! Build-only adapter. All input paths are relative to an isolated build directory.
#![forbid(unsafe_code)]

mod lower;
use ambyte::{
    CompilerContext, CoreBudget, LawpackArtifactKind, LawpackAuthoringDefinition, ResourceRef,
    TypeShapeFact,
    ast::ImportKind,
    author_lawpack, decode_lawpack_bundle, digest_core_module, encode_core_module,
    source_closure::{resolve_source_closure, source_module_digest},
    source_linker::link_source_closure,
};
use std::fs;

fn main() -> Result<(), String> {
    let definition: LawpackAuthoringDefinition =
        serde_json::from_slice(&read("lawpack.json")?).map_err(|error| error.to_string())?;
    let authored = author_lawpack(&definition, &[]).map_err(|errors| format!("{errors:?}"))?;
    let resource = |kind| {
        authored
            .artifact(kind)
            .map(|item| item.bytes())
            .ok_or_else(|| format!("missing lawpack artifact {kind:?}"))
    };
    let manifest = resource(LawpackArtifactKind::Manifest)?;
    let exports = resource(LawpackArtifactKind::Exports)?;
    let bundle =
        decode_lawpack_bundle(manifest, exports).map_err(|errors| format!("{errors:?}"))?;
    if !bundle.manifest().target_adapters.is_empty() || !definition.dependencies.is_empty() {
        return Err("unexpected adapter or dependency".to_owned());
    }
    let digest = bundle.manifest_digest_review_string();
    let helper = text("guards.edict")?;
    let pin = source_module_digest(&helper).map_err(|error| format!("{error:?}"))?;
    let root = text("replace.template")?
        .replace("$helper", &pin.to_string())
        .replace("$lawpack", &digest);
    let sources = resolve_source_closure(&root, &[&helper], Default::default())
        .map_err(|error| format!("{error:?}"))?;
    for unit in sources.modules().values() {
        for import in &unit.parsed().imports {
            match import.kind {
                ImportKind::Module => {}
                ImportKind::Lawpack
                    if import.digest.as_ref() == Some(&digest)
                        && import.package.as_ref().is_some_and(|id| {
                            id.path == ["jedit", "text"] && id.version == "1"
                        }) => {}
                _ => return Err(format!("forbidden import {:?}", import.kind)),
            }
        }
    }
    let mut context = CompilerContext::new()
        .with_operation_profile("trial.read", "continuum.profile.read-only/v1")
        .with_budget(
            "trial.bounded",
            CoreBudget {
                max_steps: 4096,
                max_allocated_bytes: 65536,
                max_output_bytes: 512,
            },
        );
    let lawpack = ResourceRef {
        coordinate: "jedit.text@1".to_owned(),
        digest: Some(digest.clone()),
    };
    for shape in &bundle.exports().types {
        context = context.with_type_shape(TypeShapeFact {
            lawpack: lawpack.clone(),
            coordinate: shape.coordinate.clone(),
            definition: shape.definition.clone(),
        });
    }
    let linked = link_source_closure(&sources).map_err(|error| format!("{error:?}"))?;
    let core = linked
        .compile(&context)
        .map_err(|errors| format!("{errors:?}"))?;
    let bytes = encode_core_module(&core).map_err(|error| format!("{error:?}"))?;
    let core_digest = digest_core_module(&core).map_err(|error| format!("{error:?}"))?;
    let tags = lower::ordinals(&core, &core_digest.to_string())?;
    write(
        "ordinals.json",
        &serde_json::to_vec(&tags).map_err(|error| error.to_string())?,
    )?;
    write("core.cbor", &bytes)?;
    write("closure.cbor", sources.canonical_bytes())?;
    write("replace.edict", root.as_bytes())?;
    write("manifest.cbor", manifest)?;
    write("exports.cbor", exports)?;
    for resource in &definition.local_resources {
        let item = authored
            .artifacts()
            .iter()
            .find(|item| item.path() == resource.output)
            .ok_or_else(|| format!("missing local resource {}", resource.name))?;
        write(item.path(), item.bytes())?;
    }
    let result = serde_json::json!({
        "lawpack": digest,
        "closure": sources.digest().to_string(),
        "core": core_digest.to_string(),
    });
    write("identities.json", result.to_string().as_bytes())
}

fn read(name: &str) -> Result<Vec<u8>, String> {
    fs::read(name).map_err(|error| format!("{name} {error}"))
}
fn text(name: &str) -> Result<String, String> {
    String::from_utf8(read(name)?).map_err(|error| format!("{name} {error}"))
}
fn write(name: &str, bytes: &[u8]) -> Result<(), String> {
    fs::write(name, bytes).map_err(|error| format!("{name} {error}"))
}
