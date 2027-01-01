//! Requests go through the proxy set in Windows, as in REST Runner 0.3.10. reqwest reads it only with its `system-proxy`
//! feature. The updater used to turn that on for the whole build. src/http.rs builds its clients the same way.
//!
//! HKEY_CURRENT_USER is a private file for this process, so the computer's own settings are neither read nor changed.
//! That is also why this test is alone in its own binary.
#![cfg(windows)]

use std::{ffi::c_void, os::windows::ffi::OsStrExt, path::Path, ptr::{null, null_mut}, sync::Arc, time::Duration};
use rest_runner_lib::{certs::{CertStore, Keychain}, http::{HttpState, TlsSpec}};
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpListener};

type Key = *mut c_void;

#[link(name = "advapi32")]
extern "system" {
    fn RegLoadAppKeyW(file: *const u16, key: *mut Key, access: u32, options: u32, reserved: u32) -> i32;
    fn RegCreateKeyExW(key: Key, name: *const u16, reserved: u32, class: *const u16, options: u32, access: u32, security: *const c_void, out: *mut Key, disposition: *mut u32) -> i32;
    fn RegSetValueExW(key: Key, name: *const u16, reserved: u32, kind: u32, data: *const u8, len: u32) -> i32;
    fn RegOverridePredefKey(key: Key, with: Key) -> i32;
}

const HKEY_CURRENT_USER: Key = 0x8000_0001u32 as i32 as isize as Key;
const KEY_ALL_ACCESS: u32 = 0xF003F;

fn wide(text: impl AsRef<std::ffi::OsStr>) -> Vec<u16> {
    text.as_ref().encode_wide().chain([0]).collect()
}

/// Turns the Windows proxy on, in a registry only this process sees.
fn set_windows_proxy(server: &str, file: &Path) {
    let server = wide(server);
    let (mut root, mut settings) = (null_mut(), null_mut());
    unsafe {
        assert_eq!(RegLoadAppKeyW(wide(file).as_ptr(), &mut root, KEY_ALL_ACCESS, 0, 0), 0);
        let path = wide("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings");
        assert_eq!(RegCreateKeyExW(root, path.as_ptr(), 0, null(), 0, KEY_ALL_ACCESS, null(), &mut settings, null_mut()), 0);
        assert_eq!(RegSetValueExW(settings, wide("ProxyEnable").as_ptr(), 0, 4, 1u32.to_le_bytes().as_ptr(), 4), 0);
        assert_eq!(RegSetValueExW(settings, wide("ProxyServer").as_ptr(), 0, 1, server.as_ptr().cast(), server.len() as u32 * 2), 0);
        assert_eq!(RegOverridePredefKey(HKEY_CURRENT_USER, root), 0);
    }
}

#[tokio::test]
async fn requests_go_through_the_proxy_set_in_windows() {
    for name in ["HTTP_PROXY", "ALL_PROXY", "NO_PROXY"] {
        std::env::remove_var(name);
    }
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let folder = tempfile::tempdir().unwrap();
    set_windows_proxy(&listener.local_addr().unwrap().to_string(), &folder.path().join("user.hiv"));
    // The open registry file keeps the folder in use until this process ends.
    let cert_dir = folder.path().join("certs");
    std::mem::forget(folder);
    tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let _ = socket.read(&mut [0; 4096]).await;
        let _ = socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 9\r\nConnection: close\r\n\r\nvia proxy").await;
    });
    let store = Arc::new(CertStore::new(cert_dir, Arc::new(Keychain)));
    let client = HttpState::new(store).client_for(&TlsSpec::default()).unwrap();
    // No server has this name, so only a proxy can answer.
    let answer = tokio::time::timeout(Duration::from_secs(5), client.get("http://system-proxy-test.invalid/").send()).await.expect("proxy request timed out").expect("the Windows proxy was not used");
    assert_eq!(answer.text().await.unwrap(), "via proxy");
}
