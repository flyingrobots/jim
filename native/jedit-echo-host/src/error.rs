use thiserror::Error;

#[derive(Debug, Error)]
pub enum HostError {
    #[error("Echo host initialization failed: {0}")]
    Echo(String),
    #[error("Jim graph-rope fact is malformed: {0}")]
    MalformedFact(String),
    #[error("Jim graph-rope request is invalid: {0}")]
    InvalidRequest(String),
    #[error("host protocol failed: {0}")]
    Protocol(String),
}

pub type HostResult<T> = Result<T, HostError>;
