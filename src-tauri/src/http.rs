//! Sends HTTP requests for the web view, so calls are not limited by browser CORS rules.
//!
//! Redirects are not followed here: `sendRequest` in src/lib/http.ts follows them
//! one hop at a time so each hop can be matched on its own.

use std::{
    collections::HashMap,
    error::Error,
    io,
    net::ToSocketAddrs,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use reqwest::{dns::{Addrs, Name, Resolve, Resolving}, redirect::Policy, Client, Identity, Method};
use serde::{Deserialize, Serialize};
use tokio::task::AbortHandle;

use crate::certs::CertStore;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
    /// Chosen by the caller so it can cancel the call with `HttpState::cancel`.
    pub id: String,
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    pub timeout_ms: Option<u64>,
    /// Maximum decoded body bytes; independently validated at the native boundary.
    pub max_response_bytes: Option<usize>,
    /// Which imported certificates this call uses. Chosen by the caller (see src/lib/certificates.ts).
    #[serde(default)]
    pub tls: TlsSpec,
}

#[derive(Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TlsSpec {
    /// Client certificate to present.
    pub cert_id: Option<String>,
    /// Extra trusted roots, added to the system ones.
    #[serde(default)]
    pub ca_ids: Vec<String>,
    /// Trust only `ca_ids`, not the system roots.
    #[serde(default)]
    pub ca_only: bool,
}

impl TlsSpec {
    fn cache_key(&self) -> String {
        let mut cas = self.ca_ids.clone();
        cas.sort();
        format!("{}|{}|{}", self.cert_id.as_deref().unwrap_or(""), cas.join(","), self.ca_only)
    }
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    pub status: u16,
    pub status_text: String,
    pub headers: Vec<(String, String)>,
    /// The body as `body_encoding` says: the text itself, or base64 of bytes that are not text (an image, a zip, anything not UTF-8).
    pub body: String,
    pub body_encoding: BodyEncoding,
    pub size_bytes: usize,
    pub duration_ms: u64,
    /// Headers this app added because the request had none of its own (User-Agent, Accept), so reports can list what was really sent.
    pub added_headers: Vec<(String, String)>,
}

/// How `HttpResponse::body` carries the bytes. Valid UTF-8 goes as text, so a text response crosses exactly as before;
/// anything else goes as base64, so no byte is lost on the way to the web view (src/lib/responseBody.ts reads both).
#[derive(Serialize, Debug, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum BodyEncoding {
    Utf8,
    Base64,
}

fn is_binary_mime(content_type: Option<&str>) -> bool {
    let mime = content_type.unwrap_or("").split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    if mime.ends_with("+xml") || mime.ends_with("+json") {
        return false;
    }
    ["image/", "audio/", "video/", "font/"].iter().any(|prefix| mime.starts_with(prefix))
        || matches!(
            mime.as_str(),
            "application/octet-stream"
                | "application/pdf"
                | "application/zip"
                | "application/gzip"
                | "application/x-gzip"
                | "application/x-tar"
                | "application/x-7z-compressed"
                | "application/x-protobuf"
                | "application/protobuf"
                | "application/msgpack"
                | "application/wasm"
        )
}

fn has_image_magic(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a])
        || bytes.starts_with(&[0xff, 0xd8, 0xff])
        || bytes.starts_with(b"GIF87a")
        || bytes.starts_with(b"GIF89a")
        || (bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP")
}

fn encode_body(content_type: Option<&str>, bytes: Vec<u8>) -> (String, BodyEncoding) {
    if bytes.is_empty() {
        return (String::new(), BodyEncoding::Utf8);
    }
    if is_binary_mime(content_type) || has_image_magic(&bytes) {
        return (BASE64.encode(&bytes), BodyEncoding::Base64);
    }
    match String::from_utf8(bytes) {
        Ok(text) => (text, BodyEncoding::Utf8),
        Err(e) => (BASE64.encode(e.as_bytes()), BodyEncoding::Base64),
    }
}

pub const CANCELLED: &str = "Request cancelled";
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum HttpErrorKind {
    Invalid,
    Preparation,
    Timeout,
    Cancelled,
    TooLarge,
    Refused,
    Dns,
    Tls,
    Closed,
    Unreachable,
    ConnectionTimeout,
    UnreadableResponse,
    Connection,
}

#[derive(Serialize, Debug)]
pub struct HttpError {
    pub kind: HttpErrorKind,
    pub message: String,
}

impl HttpError {
    fn new(kind: HttpErrorKind, message: impl Into<String>) -> Self {
        Self { kind, message: message.into() }
    }

    fn from_reqwest(error: reqwest::Error) -> Self {
        let kind = if error.is_connect() && error.is_timeout() {
            HttpErrorKind::ConnectionTimeout
        } else if error.is_builder() {
            HttpErrorKind::Invalid
        } else {
            connection_kind(&error)
        };
        Self::new(kind, describe(&error))
    }
}

// io::Error::source can skip the wrapped error itself.
fn next_cause<'a>(cause: &'a (dyn Error + 'static)) -> Option<&'a (dyn Error + 'static)> {
    cause.downcast_ref::<io::Error>()
        .and_then(|error| error.get_ref().map(|inner| inner as &dyn Error))
        .or_else(|| cause.source())
}

fn connection_kind(error: &reqwest::Error) -> HttpErrorKind {
    let mut source = error.source();
    while let Some(cause) = source {
        if cause.is::<rustls::Error>() {
            return HttpErrorKind::Tls;
        }
        if error.is_connect() && cause.is::<DnsError>() {
            return HttpErrorKind::Dns;
        }
        if let Some(error) = cause.downcast_ref::<io::Error>() {
            let kind = match error.kind() {
                io::ErrorKind::ConnectionRefused => Some(HttpErrorKind::Refused),
                io::ErrorKind::ConnectionReset
                | io::ErrorKind::ConnectionAborted
                | io::ErrorKind::BrokenPipe
                | io::ErrorKind::UnexpectedEof => Some(HttpErrorKind::Closed),
                io::ErrorKind::NetworkUnreachable | io::ErrorKind::HostUnreachable => Some(HttpErrorKind::Unreachable),
                _ => None,
            };
            if let Some(kind) = kind {
                return kind;
            }
        }
        if let Some(error) = cause.downcast_ref::<hyper::Error>() {
            if error.is_parse() {
                return HttpErrorKind::UnreadableResponse;
            }
            if error.is_incomplete_message() || error.is_closed() {
                return HttpErrorKind::Closed;
            }
        }
        source = next_cause(cause);
    }
    HttpErrorKind::Connection
}

/// getaddrinfo reports DNS failures differently across platforms.
struct SystemDns;

#[derive(Debug)]
struct DnsError(io::Error);

impl std::fmt::Display for DnsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("host name lookup failed")
    }
}

impl Error for DnsError {
    fn source(&self) -> Option<&(dyn Error + 'static)> { Some(&self.0) }
}

impl Resolve for SystemDns {
    fn resolve(&self, name: Name) -> Resolving {
        Box::pin(async move {
            let addrs = tokio::task::spawn_blocking(move || (name.as_str(), 0).to_socket_addrs())
                .await?
                .map_err(DnsError)?;
            Ok(Box::new(addrs) as Addrs)
        })
    }
}

const DEFAULT_RESPONSE_LIMIT: usize = 4 * 1024 * 1024;
const MAX_RESPONSE_LIMIT: usize = 16 * 1024 * 1024;

/// Sent when the request has no User-Agent of its own. Many firewalls and CDNs answer 403 to
/// requests without one, and Postman and curl always send one.
const DEFAULT_USER_AGENT: &str = concat!("RestRunner/", env!("CARGO_PKG_VERSION"));

/// Headers added when the request does not set them, like Postman and curl do.
/// Accept-Encoding is added by reqwest itself.
fn default_headers(headers: &[(String, String)]) -> Vec<(&'static str, &'static str)> {
    let has = |wanted: &str| headers.iter().any(|(name, _)| name.trim().eq_ignore_ascii_case(wanted));
    let mut extra = Vec::new();
    if !has("user-agent") {
        extra.push(("User-Agent", DEFAULT_USER_AGENT));
    }
    if !has("accept") {
        extra.push(("Accept", "*/*"));
    }
    extra
}

pub struct HttpState {
    certs: Arc<CertStore>,
    /// One client per TLS setup, so a batch against one host reuses its connections and handshakes.
    clients: Mutex<HashMap<String, Client>>,
    in_flight: Mutex<HashMap<String, AbortHandle>>,
    response_slots: tokio::sync::Semaphore,
}

impl HttpState {
    pub fn new(certs: Arc<CertStore>) -> Self {
        Self { certs, clients: Mutex::new(HashMap::new()), in_flight: Mutex::new(HashMap::new()), response_slots: tokio::sync::Semaphore::new(4) }
    }

    /// Forgets built clients. Call after a certificate changes or is deleted.
    pub fn clear_clients(&self) {
        self.clients.lock().unwrap().clear();
    }

    pub fn client_for(&self, tls: &TlsSpec) -> Result<Client, String> {
        let key = tls.cache_key();
        if let Some(client) = self.clients.lock().unwrap().get(&key) {
            return Ok(client.clone());
        }
        let mut builder = Client::builder().redirect(Policy::none()).dns_resolver(Arc::new(SystemDns));
        if let Some(id) = &tls.cert_id {
            let identity = Identity::from_pem(&self.certs.identity_pem(id)?)
                .map_err(|e| format!("Could not use the client certificate: {}", describe(&e)))?;
            builder = builder.identity(identity);
        }
        if tls.ca_only && !tls.ca_ids.is_empty() {
            builder = builder.tls_built_in_root_certs(false);
        }
        for id in &tls.ca_ids {
            let roots = reqwest::Certificate::from_pem_bundle(&self.certs.ca_pem(id)?)
                .map_err(|e| format!("Could not use the CA certificate: {}", describe(&e)))?;
            for root in roots {
                builder = builder.add_root_certificate(root);
            }
        }
        let client = builder
            .build()
            .map_err(|e| format!("Could not start the HTTP client: {}", describe(&e)))?;
        self.clients.lock().unwrap().insert(key, client.clone());
        Ok(client)
    }

    pub async fn send(
        self: &Arc<Self>,
        req: HttpRequest,
        registered: impl FnOnce(),
    ) -> Result<HttpResponse, HttpError> {
        let id = req.id.clone();
        let this = self.clone();
        let deadline = req.timeout_ms
            .map(|ms| tokio::time::Instant::now().checked_add(Duration::from_millis(ms))
                .ok_or_else(|| HttpError::new(HttpErrorKind::Invalid, "Request time limit is out of range")))
            .transpose()?;
        let task = tokio::spawn(async move {
            let work = async {
                let _slot = this.response_slots.acquire().await
                    .map_err(|_| HttpError::new(HttpErrorKind::Connection, "HTTP service stopped"))?;
                // Building a client reads files and the keychain, which can block.
                let tls = req.tls.clone();
                let client_state = this.clone();
                let client = tokio::task::spawn_blocking(move || client_state.client_for(&tls))
                    .await
                    .map_err(|e| HttpError::new(HttpErrorKind::Connection, format!("The request stopped unexpectedly: {e}")))?
                    .map_err(|e| HttpError::new(HttpErrorKind::Preparation, e))?;
                perform(client, req).await
            };
            if let Some(deadline) = deadline {
                tokio::time::timeout_at(deadline, work).await.unwrap_or_else(|_| {
                    Err(HttpError::new(HttpErrorKind::Timeout, "The native request deadline elapsed"))
                })
            } else {
                work.await
            }
        });
        self.in_flight.lock().unwrap().insert(id.clone(), task.abort_handle());
        registered();
        let joined = task.await;
        self.in_flight.lock().unwrap().remove(&id);
        match joined {
            Ok(result) => result,
            Err(e) if e.is_cancelled() => Err(HttpError::new(HttpErrorKind::Cancelled, CANCELLED)),
            Err(e) => Err(HttpError::new(HttpErrorKind::Connection, format!("The request stopped unexpectedly: {e}"))),
        }
    }

    /// Aborts a call in flight. Does nothing when it already finished.
    pub fn cancel(&self, id: &str) {
        if let Some(handle) = self.in_flight.lock().unwrap().remove(id) {
            handle.abort();
        }
    }
}

async fn perform(client: Client, req: HttpRequest) -> Result<HttpResponse, HttpError> {
    let start = Instant::now();
    let limit = req.max_response_bytes.unwrap_or(DEFAULT_RESPONSE_LIMIT);
    if !(1..=MAX_RESPONSE_LIMIT).contains(&limit) {
        return Err(HttpError::new(HttpErrorKind::Invalid, format!("Response limit must be between 1 and {MAX_RESPONSE_LIMIT} bytes")));
    }
    let method = Method::from_bytes(req.method.as_bytes())
        .map_err(|e| HttpError::new(HttpErrorKind::Invalid, e.to_string()))?;
    let mut builder = client.request(method, &req.url);
    let added = default_headers(&req.headers);
    for (name, value) in &added {
        builder = builder.header(*name, *value);
    }
    for (name, value) in &req.headers {
        builder = builder.header(name.as_str(), value.as_str());
    }
    if let Some(body) = req.body {
        builder = builder.body(body);
    }
    let mut res = builder.send().await.map_err(HttpError::from_reqwest)?;
    let status = res.status();
    let headers: Vec<(String, String)> = res
        .headers()
        .iter()
        .map(|(name, value)| (name.to_string(), String::from_utf8_lossy(value.as_bytes()).into_owned()))
        .collect();
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|error| {
        HttpError::new(HttpErrorKind::UnreadableResponse, describe(&error))
    })? {
        if chunk.len() > limit - bytes.len() {
            return Err(HttpError::new(HttpErrorKind::TooLarge, format!("Response exceeded {limit} bytes")));
        }
        bytes.extend_from_slice(&chunk);
    }
    let size_bytes = bytes.len();
    let content_type = headers.iter().find(|(name, _)| name.eq_ignore_ascii_case("content-type")).map(|(_, value)| value.as_str());
    let (body, body_encoding) = encode_body(content_type, bytes);
    Ok(HttpResponse {
        status: status.as_u16(),
        status_text: status.canonical_reason().unwrap_or("").to_string(),
        headers,
        body,
        body_encoding,
        size_bytes,
        duration_ms: start.elapsed().as_millis() as u64,
        added_headers: added.iter().map(|(n, v)| (n.to_string(), v.to_string())).collect(),
    })
}

/// The error and its causes on one line, since reqwest's own message hides the reason.
fn describe(err: &reqwest::Error) -> String {
    let mut text = err.to_string();
    let mut source = err.source();
    while let Some(cause) = source {
        text.push_str(": ");
        text.push_str(&cause.to_string());
        source = cause.source();
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };

    /// Answers every connection with `response` once the request headers arrive.
    async fn serve(response: &'static str, delay_ms: u64) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            loop {
                let (mut socket, _) = listener.accept().await.unwrap();
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 8192];
                    let _ = socket.read(&mut buf).await;
                    tokio::time::sleep(Duration::from_millis(delay_ms)).await;
                    let _ = socket.write_all(response.as_bytes()).await;
                });
            }
        });
        format!("http://{addr}/")
    }

    fn request(url: &str) -> HttpRequest {
        HttpRequest {
            id: "t1".into(),
            method: "GET".into(),
            url: url.into(),
            headers: vec![],
            body: None,
            timeout_ms: None,
            max_response_bytes: None,
            tls: TlsSpec::default(),
        }
    }

    pub(crate) fn plain_state() -> Arc<HttpState> {
        use crate::certs::PassphraseStore;
        struct None_;
        impl PassphraseStore for None_ {
            fn get(&self, _: &str) -> Option<String> {
                None
            }
            fn set(&self, _: &str, _: &str) -> Result<(), String> {
                Ok(())
            }
            fn delete(&self, _: &str) {}
        }
        Arc::new(HttpState::new(Arc::new(CertStore::new(std::env::temp_dir().join("rr-none"), Arc::new(None_)))))
    }

    #[tokio::test]
    async fn a_missing_ca_file_is_a_preparation_failure() {
        let mut req = request("https://127.0.0.1:9/");
        req.tls.ca_ids.push("missing-ca-for-test".into());
        let error = plain_state().send(req, || {}).await.unwrap_err();
        assert_eq!(error.message, "The CA file is missing. Import the certificate again.");
        assert_eq!(serde_json::to_value(error.kind).unwrap(), "preparation");
    }

    #[tokio::test]
    async fn reports_unreadable_server_responses() {
        for response in [
            "HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: 8\r\nConnection: close\r\n\r\nnot gzip",
            "SSH-2.0-synthetic\r\n",
        ] {
            let url = serve(response, 0).await;
            let error = plain_state().send(request(&url), || {}).await.unwrap_err();
            assert_eq!(serde_json::to_value(&error.kind).unwrap(), "unreadable-response", "{error:?}");
        }
    }

    #[tokio::test]
    async fn a_connect_timeout_is_distinct_from_the_request_deadline() {
        struct TimedOutResolver;
        impl reqwest::dns::Resolve for TimedOutResolver {
            fn resolve(&self, _: reqwest::dns::Name) -> reqwest::dns::Resolving {
                Box::pin(async {
                    Err(io::Error::from(io::ErrorKind::TimedOut).into())
                })
            }
        }
        let client = reqwest::Client::builder().no_proxy()
            .dns_resolver(Arc::new(TimedOutResolver)).build().unwrap();
        let error = client.get("https://api.test/").send().await.unwrap_err();
        assert!(error.is_connect() && error.is_timeout(), "{error:?}");
        let error = HttpError::from_reqwest(error);
        assert_eq!(serde_json::to_value(&error.kind).unwrap(), "connection-timeout");
    }

    #[tokio::test]
    async fn response_limit_counts_streamed_bytes() {
        for (wire, expected) in [
            ("HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\nabcd", true),
            ("HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nabcde", true),
            ("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\nabcdef", false),
            ("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n3\r\nabc\r\n3\r\ndef\r\n0\r\n\r\n", false),
        ] {
            let url = serve(wire, 0).await;
            let mut req = request(&url);
            req.max_response_bytes = Some(5);
            let result = plain_state().send(req, || {}).await;
            assert_eq!(result.is_ok(), expected, "{result:?}");
            if !expected { assert_eq!(result.unwrap_err().kind, HttpErrorKind::TooLarge); }
        }
    }

    #[tokio::test]
    async fn response_limit_counts_decompressed_bytes() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0; 1024];
            let _ = socket.read(&mut request).await;
            let body: &[u8] = &[31, 139, 8, 0, 0, 0, 0, 0, 2, 255, 75, 76, 74, 78, 73, 77, 75, 207, 200, 204, 2, 0, 58, 112, 129, 57, 10, 0, 0, 0];
            let header = format!("HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            let _ = socket.write_all(header.as_bytes()).await;
            let _ = socket.write_all(body).await;
        });
        let mut req = request(&format!("http://{addr}/"));
        req.max_response_bytes = Some(5);
        assert_eq!(plain_state().send(req, || {}).await.unwrap_err().kind, HttpErrorKind::TooLarge);
    }

    #[tokio::test]
    async fn returns_status_headers_and_body() {
        let url = serve("HTTP/1.1 201 Created\r\nX-Test: yes\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhéllo", 0).await;
        let state = plain_state();
        let res = state.send(request(&url), || {}).await.unwrap();
        assert_eq!(res.status, 201);
        assert_eq!(res.status_text, "Created");
        assert!(res.headers.contains(&("x-test".to_string(), "yes".to_string())));
        assert_eq!(res.body, "héll"); // Content-Length 5 counts the two bytes of é
        assert_eq!(res.body_encoding, BodyEncoding::Utf8);
        assert_eq!(res.size_bytes, 5);
    }

    #[tokio::test]
    async fn binary_body_arrives_as_base64_byte_for_byte() {
        let bytes: &'static [u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff];
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let _ = socket.read(&mut [0; 1024]).await;
            let header = format!("HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", bytes.len());
            let _ = socket.write_all(header.as_bytes()).await;
            let _ = socket.write_all(bytes).await;
        });
        let res = plain_state().send(request(&format!("http://{addr}/")), || {}).await.unwrap();
        assert_eq!(res.body_encoding, BodyEncoding::Base64);
        assert_eq!(BASE64.decode(&res.body).unwrap(), bytes);
        assert_eq!(res.size_bytes, bytes.len());
    }

    #[test]
    fn body_goes_as_text_when_utf8_and_as_base64_otherwise() {
        assert_eq!(encode_body(None, b"a,b\n1,2".to_vec()), ("a,b\n1,2".to_string(), BodyEncoding::Utf8));
        assert_eq!(encode_body(Some("text/csv"), Vec::new()), (String::new(), BodyEncoding::Utf8));
        assert_eq!(encode_body(Some("image/png"), Vec::new()), (String::new(), BodyEncoding::Utf8));
        assert_eq!(encode_body(Some("text/csv"), b"caf\xe9".to_vec()), ("Y2Fm6Q==".to_string(), BodyEncoding::Base64));
        let wire = serde_json::to_value(HttpResponse { status: 200, status_text: String::new(), headers: vec![], body: String::new(), body_encoding: BodyEncoding::Base64, size_bytes: 0, duration_ms: 0, added_headers: vec![] }).unwrap();
        assert_eq!(wire["bodyEncoding"], "base64");
        assert_eq!(serde_json::to_value(BodyEncoding::Utf8).unwrap(), "utf8");
    }

    #[test]
    fn utf8_bytes_of_an_image_or_a_binary_type_still_go_as_base64() {
        let gif: &[u8] = b"GIF89a\x01\x00\x01\x00\x00\x00\x00;";
        assert!(std::str::from_utf8(gif).is_ok());
        assert_eq!(encode_body(None, gif.to_vec()), (BASE64.encode(gif), BodyEncoding::Base64));
        assert_eq!(encode_body(Some("text/plain"), gif.to_vec()).1, BodyEncoding::Base64);
        assert_eq!(encode_body(Some("application/pdf; charset=binary"), b"%PDF-1.4".to_vec()).1, BodyEncoding::Base64);
        assert_eq!(encode_body(Some("Audio/Mpeg"), b"ID3".to_vec()).1, BodyEncoding::Base64);
        assert_eq!(encode_body(Some("image/svg+xml"), b"<svg/>".to_vec()), ("<svg/>".to_string(), BodyEncoding::Utf8));
        assert_eq!(encode_body(Some("application/json"), b"{}".to_vec()).1, BodyEncoding::Utf8);
        assert_eq!(encode_body(Some("application/atom+xml"), b"<a/>".to_vec()).1, BodyEncoding::Utf8);
    }

    #[test]
    fn body_encoding_matches_the_shared_fixture() {
        let cases: Vec<serde_json::Value> = serde_json::from_str(include_str!("../../src/lib/__fixtures__/bodyEncoding.json")).unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let hex = case["hex"].as_str().unwrap();
            let bytes: Vec<u8> = (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap()).collect();
            let expected = if case["encoding"] == "base64" { BodyEncoding::Base64 } else { BodyEncoding::Utf8 };
            assert_eq!(encode_body(case["contentType"].as_str(), bytes).1, expected, "{}", case["name"]);
        }
    }

    #[test]
    fn lossy_text_the_web_view_must_match() {
        let cases: [(&[u8], &str); 5] = [
            (b"caf\xe9", "caf\u{FFFD}"),
            (b"\xf0\x9f\x98", "\u{FFFD}"),
            (b"a\xc0\xafb", "a\u{FFFD}\u{FFFD}b"),
            (b"\xed\xa0\x80x", "\u{FFFD}\u{FFFD}\u{FFFD}x"),
            (b"\xef\xbb\xbfhi\xff", "\u{FEFF}hi\u{FFFD}"),
        ];
        for (bytes, text) in cases {
            assert_eq!(String::from_utf8_lossy(bytes), text, "{bytes:?}");
        }
    }

    /// Answers with the request it received, so a test can read the headers that were sent.
    async fn echo() -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 8192];
            let n = socket.read(&mut buf).await.unwrap();
            let body = String::from_utf8_lossy(&buf[..n]).into_owned();
            let reply = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            let _ = socket.write_all(reply.as_bytes()).await;
        });
        format!("http://{addr}/")
    }

    #[tokio::test]
    async fn sends_default_user_agent_and_accept() {
        let url = echo().await;
        let res = plain_state().send(request(&url), || {}).await.unwrap();
        let sent = res.body.to_lowercase();
        assert!(sent.contains("user-agent: restrunner/"), "{sent}");
        assert!(sent.contains("accept: */*"), "{sent}");
        let names: Vec<&str> = res.added_headers.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names, ["User-Agent", "Accept"]);
        assert!(res.added_headers[0].1.starts_with("RestRunner/"));
        assert_eq!(res.added_headers[1].1, "*/*");
    }

    #[tokio::test]
    async fn keeps_the_callers_user_agent_and_accept() {
        let url = echo().await;
        let mut req = request(&url);
        req.headers = vec![("user-agent".into(), "Mine/1".into()), ("Accept".into(), "application/json".into())];
        let res = plain_state().send(req, || {}).await.unwrap();
        let sent = res.body.to_lowercase();
        assert!(sent.contains("user-agent: mine/1"), "{sent}");
        assert!(!sent.contains("restrunner"), "{sent}");
        assert_eq!(sent.matches("accept:").count(), 1, "{sent}");
        assert!(sent.contains("accept: application/json"), "{sent}");
        assert!(res.added_headers.is_empty());
    }

    #[tokio::test]
    async fn does_not_follow_redirects() {
        let url = serve("HTTP/1.1 302 Found\r\nLocation: /next\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", 0).await;
        let state = plain_state();
        let res = state.send(request(&url), || {}).await.unwrap();
        assert_eq!(res.status, 302);
        assert!(res.headers.contains(&("location".to_string(), "/next".to_string())));
    }

    #[tokio::test]
    async fn cancel_aborts_a_slow_call() {
        let url = serve("HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", 5000).await;
        let state = plain_state();
        let running = {
            let state = state.clone();
            tokio::spawn(async move { state.send(request(&url), || {}).await })
        };
        tokio::time::sleep(Duration::from_millis(200)).await;
        state.cancel("t1");
        assert_eq!(running.await.unwrap().unwrap_err().kind, HttpErrorKind::Cancelled);
    }

    #[tokio::test]
    async fn times_out_while_waiting_for_headers() {
        let url = serve("HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", 5000).await;
        let state = plain_state();
        let mut req = request(&url);
        req.timeout_ms = Some(100);
        assert_eq!(state.send(req, || {}).await.unwrap_err().kind, HttpErrorKind::Timeout);
    }

    #[tokio::test]
    async fn times_out_while_waiting_for_the_body() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let (started, headers_written) = tokio::sync::oneshot::channel();
        let peer = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let _ = socket.read(&mut [0; 1024]).await.unwrap();
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nhi").await.unwrap();
            started.send(()).unwrap();
            tokio::time::sleep(Duration::from_secs(5)).await;
        });
        let mut req = request(&format!("http://{addr}/"));
        req.timeout_ms = Some(500);
        assert_eq!(plain_state().send(req, || {}).await.unwrap_err().kind, HttpErrorKind::Timeout);
        headers_written.await.unwrap();
        peer.abort();
    }

    #[tokio::test]
    async fn classifies_a_refused_loopback_port() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        drop(listener);
        let err = plain_state().send(request(&format!("http://{addr}/")), || {}).await.unwrap_err();
        assert_eq!(err.kind, HttpErrorKind::Refused, "{err:?}");
        assert!(!err.message.is_empty());
    }

    #[tokio::test]
    async fn classifies_an_unresolvable_host() {
        let mut req = request("http://rest-runner-transport-test.invalid/");
        req.timeout_ms = Some(5000);
        let err = plain_state().send(req, || {}).await.unwrap_err();
        assert_eq!(err.kind, HttpErrorKind::Dns, "{err:?}");
    }
}
